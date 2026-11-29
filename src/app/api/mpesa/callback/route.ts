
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
        {
          ResultCode: 1,
          ResultDesc: "Invalid callback payload.",
        },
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
        {
          ResultCode: 1,
          ResultDesc: "Missing transaction details.",
        },
        { status: 400 }
      );
    }

    let amount: number | null = null;
    let phoneNumber: string | null = null;
    let receiptNumber: string | null = null;

    // Successful callbacks must contain payment metadata.
    if (resultCode === 0) {
      const metadata = callback.CallbackMetadata?.Item;

      if (!Array.isArray(metadata)) {
        throw new Error(
          "Successful payment has no callback metadata."
        );
      }

      const amountValue = getMetadataValue(
        metadata,
        "Amount"
      );

      const phoneValue = getMetadataValue(
        metadata,
        "PhoneNumber"
      );

      const receiptValue = getMetadataValue(
        metadata,
        "MpesaReceiptNumber"
      );

      amount = Number(amountValue);

      phoneNumber =
        phoneValue === undefined
          ? null
          : String(phoneValue).replace(/\D/g, "");

      receiptNumber =
        receiptValue === undefined
          ? null
          : String(receiptValue).trim();

      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !phoneNumber ||
        !receiptNumber
      ) {
        throw new Error(
          "Successful payment metadata is incomplete."
        );
      }
    }

    // Supabase checks the matching pending payment,
    // expected amount, phone number and receipt.
    const { data: activated, error } =
      await supabaseAdmin.rpc(
        "activate_mpesa_subscription",
        {
          p_checkout_request_id: checkoutRequestId,
          p_merchant_request_id: merchantRequestId,
          p_result_code: resultCode,
          p_result_description: resultDescription,
          p_amount: amount,
          p_phone_number: phoneNumber,
          p_receipt_number: receiptNumber,
        }
      );

    if (error) {
      console.error(
        "M-Pesa subscription processing failed:",
        error
      );

      throw error;
    }

    if (!activated) {
      console.error(
        "M-Pesa callback did not match a subscription:",
        checkoutRequestId
      );
    } else {
      console.log(
        "M-Pesa callback processed successfully:",
        checkoutRequestId,
        "Result:",
        resultCode
      );
    }

    return NextResponse.json({
      ResultCode: 0,
      ResultDesc: activated
        ? "Payment result processed."
        : "Callback received. No matching subscription found.",
    });
  } catch (error) {
    console.error("M-Pesa callback error:", error);

    return NextResponse.json(
      {
        ResultCode: 1,
        ResultDesc: "Unable to process payment callback.",
      },
      { status: 500 }
    );
  }
}
