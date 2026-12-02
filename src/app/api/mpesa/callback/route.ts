
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type CallbackItem = {
  Name?: string;
  Value?: unknown;
};

function getMetadataValue(
  items: CallbackItem[],
  name: string
) {
  return items.find((item) => item.Name === name)?.Value;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const callback = body?.Body?.stkCallback;

    if (!callback) {
      return NextResponse.json(
        { ResultCode: 1, ResultDesc: "Invalid callback." },
        { status: 400 }
      );
    }

    const checkoutRequestId = String(
      callback.CheckoutRequestID ?? ""
    );

    const merchantRequestId = String(
      callback.MerchantRequestID ?? ""
    );

    const resultCode = Number(callback.ResultCode);
    const resultDescription = String(
      callback.ResultDesc ?? "M-Pesa transaction result."
    );

    if (
      !checkoutRequestId ||
      !merchantRequestId ||
      !Number.isInteger(resultCode)
    ) {
      return NextResponse.json(
        { ResultCode: 1, ResultDesc: "Missing transaction details." },
        { status: 400 }
      );
    }

    // Failed callbacks can safely update the payment as failed.
    if (resultCode !== 0) {
      const { error } = await supabaseAdmin.rpc(
        "activate_mpesa_subscription",
        {
          p_checkout_request_id: checkoutRequestId,
          p_merchant_request_id: merchantRequestId,
          p_result_code: resultCode,
          p_result_description: resultDescription,
          p_amount: null,
          p_phone_number: null,
          p_receipt_number: null,
        }
      );

      if (error) throw error;

      console.log(
        "M-Pesa unsuccessful result recorded:",
        checkoutRequestId,
        resultCode
      );

      return NextResponse.json({
        ResultCode: 0,
        ResultDesc: "Transaction result recorded."
      });
    }

    // Store successful callback details for later
    // independent verification. Do NOT activate here.
    const metadata = callback.CallbackMetadata?.Item;

    if (!Array.isArray(metadata)) {
      throw new Error("Successful callback has no metadata.");
    }

    const amount = Number(
      getMetadataValue(metadata, "Amount")
    );

    const phoneNumber = String(
      getMetadataValue(metadata, "PhoneNumber") ?? ""
    ).replace(/\D/g, "");

    const receiptNumber = String(
      getMetadataValue(metadata, "MpesaReceiptNumber") ?? ""
    ).trim();

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !phoneNumber ||
      !receiptNumber
    ) {
      throw new Error("Successful callback metadata is incomplete.");
    }

    const { data: payment, error: lookupError } =
      await supabaseAdmin
        .from("subscription_payments")
        .select("id, merchant_request_id, status")
        .eq("checkout_request_id", checkoutRequestId)
        .maybeSingle();

    if (lookupError) throw lookupError;

    if (
      !payment ||
      payment.merchant_request_id !== merchantRequestId
    ) {
      throw new Error("Callback does not match a payment.");
    }

    if (payment.status === "paid") {
      return NextResponse.json({
        ResultCode: 0,
        ResultDesc: "Payment already processed."
      });
    }

    if (payment.status !== "pending") {
      throw new Error("Payment is not pending.");
    }

    const { error: updateError } = await supabaseAdmin
      .from("subscription_payments")
      .update({
        callback_amount: amount,
        callback_phone_number: phoneNumber,
        mpesa_receipt_number: receiptNumber,
        result_code: "0",
        result_description: resultDescription
      })
      .eq("id", payment.id)
      .eq("status", "pending");

    if (updateError) throw updateError;

    console.log(
      "M-Pesa successful callback saved for verification:",
      checkoutRequestId
    );

    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: "Callback received for payment verification."
    });

  } catch (error) {
    console.error("M-Pesa callback error:", error);

    return NextResponse.json(
      {
        ResultCode: 1,
        ResultDesc: "Unable to process callback."
      },
      { status: 500 }
    );
  }
}
