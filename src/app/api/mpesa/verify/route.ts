
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function getNairobiTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";

  return (
    part("year") +
    part("month") +
    part("day") +
    part("hour") +
    part("minute") +
    part("second")
  );
}

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Please log in first." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const paymentId = String(body.paymentId ?? "");

    if (!paymentId) {
      return NextResponse.json(
        { error: "Payment ID is required." },
        { status: 400 }
      );
    }

    const { data: payment, error: paymentError } =
      await supabaseAdmin
        .from("subscription_payments")
        .select(
          "id, owner_id, amount, phone_number, checkout_request_id, merchant_request_id, status, callback_amount, callback_phone_number, mpesa_receipt_number, result_description"
        )
        .eq("id", paymentId)
        .eq("owner_id", user.id)
        .maybeSingle();

    if (paymentError) throw paymentError;

    if (!payment) {
      return NextResponse.json(
        { error: "Payment not found." },
        { status: 404 }
      );
    }

    // Already paid: never process the transaction twice.
    if (payment.status === "paid") {
      return NextResponse.json({
        success: true,
        status: "paid",
        message: "This payment is already confirmed."
      });
    }

    // Failed transactions should receive a clear response.
    if (payment.status === "failed") {
      return NextResponse.json({
        success: false,
        status: "failed",
        message:
          payment.result_description ||
          "This M-Pesa payment was unsuccessful. Please start a new payment."
      });
    }

    if (payment.status !== "pending") {
      return NextResponse.json({
        success: false,
        status: payment.status,
        message:
          "This payment cannot be verified. Please start a new payment."
      });
    }

    if (
      !payment.checkout_request_id ||
      !payment.merchant_request_id ||
      payment.callback_amount === null ||
      !payment.callback_phone_number ||
      !payment.mpesa_receipt_number
    ) {
      return NextResponse.json({
        success: false,
        status: "pending",
        message:
          "Waiting for the M-Pesa callback. Please try again shortly."
      });
    }

    const consumerKey = process.env.MPESA_CONSUMER_KEY;
    const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
    const shortcode = process.env.MPESA_SHORTCODE;
    const passkey = process.env.MPESA_PASSKEY;
    const environment = process.env.MPESA_ENVIRONMENT;

    if (
      !consumerKey ||
      !consumerSecret ||
      !shortcode ||
      !passkey ||
      !environment
    ) {
      throw new Error("M-Pesa configuration is incomplete.");
    }

    if (
      environment !== "sandbox" &&
      environment !== "production"
    ) {
      throw new Error("Invalid M-Pesa environment.");
    }

    const baseUrl =
      environment === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";

    const timestamp = getNairobiTimestamp();

    const password = Buffer.from(
      shortcode + passkey + timestamp
    ).toString("base64");

    const basicAuth = Buffer.from(
      consumerKey + ":" + consumerSecret
    ).toString("base64");

    const tokenResponse = await fetch(
      `${baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
      {
        method: "GET",
        headers: {
          Authorization: `Basic ${basicAuth}`
        },
        cache: "no-store"
      }
    );

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok || !tokenData.access_token) {
      console.error("M-Pesa verification authentication failed.");

      return NextResponse.json(
        { error: "Unable to authenticate with M-Pesa." },
        { status: 502 }
      );
    }

    const queryResponse = await fetch(
      `${baseUrl}/mpesa/stkpushquery/v1/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          BusinessShortCode: shortcode,
          Password: password,
          Timestamp: timestamp,
          CheckoutRequestID: payment.checkout_request_id
        }),
        cache: "no-store"
      }
    );

    const queryData = await queryResponse.json();

    if (!queryResponse.ok || queryData.ResponseCode !== "0") {
      console.error("M-Pesa STK Query request was unsuccessful.");

      return NextResponse.json({
        success: false,
        status: "pending",
        message:
          "Safaricom has not confirmed the transaction yet. Please try again."
      });
    }

    const returnedCheckoutId = String(
      queryData.CheckoutRequestID ?? ""
    );

    const returnedMerchantId = String(
      queryData.MerchantRequestID ?? ""
    );

    if (
      returnedCheckoutId !== payment.checkout_request_id ||
      returnedMerchantId !== payment.merchant_request_id
    ) {
      console.error("M-Pesa verification ID mismatch.");

      return NextResponse.json(
        { error: "Transaction verification did not match." },
        { status: 409 }
      );
    }

    if (String(queryData.ResultCode) !== "0") {
      return NextResponse.json({
        success: false,
        status: "pending",
        message:
          "Safaricom has not confirmed successful payment yet. Please try again shortly."
      });
    }

    const { data: activated, error: activationError } =
      await supabaseAdmin.rpc(
        "activate_mpesa_subscription",
        {
          p_checkout_request_id: payment.checkout_request_id,
          p_merchant_request_id: payment.merchant_request_id,
          p_result_code: 0,
          p_result_description:
            String(
              queryData.ResultDesc ??
              "Payment verified by Safaricom."
            ),
          p_amount: payment.callback_amount,
          p_phone_number: payment.callback_phone_number,
          p_receipt_number: payment.mpesa_receipt_number
        }
      );

    if (activationError) throw activationError;

    if (!activated) {
      return NextResponse.json(
        {
          error:
            "Payment verification could not be matched to the subscription."
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      status: "paid",
      message: "Payment verified. Your subscription is now active."
    });

  } catch (error) {
    console.error("M-Pesa verification error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to verify M-Pesa payment."
      },
      { status: 500 }
    );
  }
}
