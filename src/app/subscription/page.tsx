"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";

type Plan = "free" | "pro" | "business";

type Subscription = {
  plan: Plan;
  status: string;
  current_period_start: string;
  current_period_end: string | null;
};

type Usage = {
  products: number;
  customers: number;
  sales: number;
};

const plans = [
  {
    id: "free" as Plan,
    name: "Free",
    price: 0,
    description: "Essential tools to get your business started.",
    features: [
      "1 business account",
      "Up to 50 products",
      "Up to 100 sales per month",
      "Up to 50 customers",
      "Business dashboard",
      "Basic reports",
      "Sales and expense tracking",
    ],
  },
  {
    id: "pro" as Plan,
    name: "Pro",
    price: 199,
    description: "More control and insight as your business grows.",
    features: [
      "Everything in Free",
      "Up to 500 products",
      "Up to 1,000 sales per month",
      "Up to 500 customers",
      "Inventory management",
      "Stock movement history",
      "Customer debts and payments",
      "Advanced reports",
    ],
  },
  {
    id: "business" as Plan,
    name: "Business",
    price: 499,
    description: "For established and expanding businesses.",
    features: [
      "Everything in Pro",
      "Unlimited products",
      "Unlimited sales",
      "Unlimited customers",
      "Advanced business insights",
      "Expanded reporting",
      "Priority support",
    ],
  },
];

const limits: Record<Plan, Usage> = {
  free: { products: 50, customers: 50, sales: 100 },
  pro: { products: 500, customers: 500, sales: 1000 },
  business: {
    products: Infinity,
    customers: Infinity,
    sales: Infinity,
  },
};

const panelStyle: React.CSSProperties = {
  background: "white",
  border: "1px solid #e1e9e3",
  borderRadius: 13,
  padding: 21,
  marginBottom: 20,
};

export default function SubscriptionPage() {
  const [subscription, setSubscription] =
    useState<Subscription | null>(null);

  const [businessName, setBusinessName] = useState("");
  const [usage, setUsage] = useState<Usage>({
    products: 0,
    customers: 0,
    sales: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [phoneNumber, setPhoneNumber] = useState("");
  const [paymentLoading, setPaymentLoading] = useState<Plan | null>(null);
  const [paymentMessage, setPaymentMessage] = useState("");
  const [paymentError, setPaymentError] = useState("");

  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState("");
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);

  const loadSubscription = useCallback(async (): Promise<boolean> => {
    setError("");

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error("Please log in to view your subscription.");
      }

      const { data: business, error: businessError } =
        await supabase
          .from("businesses")
          .select("id, business_name")
          .eq("owner_id", user.id)
          .maybeSingle();

      if (businessError) throw businessError;

      if (!business) {
        throw new Error(
          "No business profile found. Please complete your business setup."
        );
      }

      const { data: currentSubscription, error: subError } =
        await supabase
          .from("business_subscriptions")
          .select(
            "plan, status, current_period_start, current_period_end"
          )
          .eq("business_id", business.id)
          .maybeSingle();

      if (subError) throw subError;

      if (!currentSubscription) {
        throw new Error(
          "Your subscription record was not found. Please contact support."
        );
      }

      const now = new Date();
      const monthStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        1
      );
      const nextMonth = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        1
      );

      const [
        productsResult,
        customersResult,
        salesResult,
      ] = await Promise.all([
        supabase
          .from("products")
          .select("id", { count: "exact", head: true })
          .eq("business_id", business.id),

        supabase
          .from("customers")
          .select("id", { count: "exact", head: true })
          .eq("business_id", business.id),

        supabase
          .from("sales")
          .select("id", { count: "exact", head: true })
          .eq("business_id", business.id)
          .gte("created_at", monthStart.toISOString())
          .lt("created_at", nextMonth.toISOString()),
      ]);

      if (productsResult.error) throw productsResult.error;
      if (customersResult.error) throw customersResult.error;
      if (salesResult.error) throw salesResult.error;

      setBusinessName(business.business_name);
      setSubscription(currentSubscription as Subscription);

      setUsage({
        products: productsResult.count ?? 0,
        customers: customersResult.count ?? 0,
        sales: salesResult.count ?? 0,
      });

      return true;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load your subscription."
      );

      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSubscription();
  }, [loadSubscription]);

  async function refreshSubscriptionStatus() {
    if (refreshing) return;

    setRefreshing(true);
    setRefreshMessage("");
    setError("");

    try {
      if (pendingPaymentId) {
        const response = await fetch("/api/mpesa/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            paymentId: pendingPaymentId,
          }),
        });

        const result = await response.json();

        if (result.status === "paid" && result.success) {
          setPendingPaymentId(null);
          setPaymentMessage(result.message || "Payment verified successfully.");
          await loadSubscription();
          setRefreshMessage(
            "Payment verified successfully. Your subscription has been updated."
          );
          return;
        }

        if (!response.ok && response.status !== 202) {
          throw new Error(
            result.error || result.message || "Unable to verify this payment."
          );
        }

        setRefreshMessage(
          result.message ||
            "Safaricom has not confirmed the payment yet. Please wait a little and try again."
        );
        return;
      }

      const success = await loadSubscription();

      if (success) {
        setRefreshMessage(
          "Subscription details refreshed. If you have just made a payment, wait for its M-Pesa callback before verifying."
        );
      } else {
        setRefreshMessage(
          "We could not refresh your subscription. Please check the error above and try again."
        );
      }
    } catch (err) {
      setRefreshMessage(
        err instanceof Error
          ? err.message
          : "Unable to verify or refresh your subscription."
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function startMpesaPayment(plan: Plan) {
    if (plan === "free") return;

    setPaymentError("");
    setPaymentMessage("");

    const phone = phoneNumber.trim();

    if (!phone) {
      setPaymentError("Please enter your M-Pesa phone number.");
      return;
    }

    setPaymentLoading(plan);

    try {
      const response = await fetch("/api/mpesa/stk-push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          plan,
          phoneNumber: phone,
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ||
            result.message ||
            "Unable to start the M-Pesa payment. Please try again."
        );
      }

      if (!result.paymentId) {
        throw new Error(
          "M-Pesa request was sent, but its payment reference was not returned. Please contact support before retrying."
        );
      }

      setPendingPaymentId(result.paymentId);

      setPaymentMessage(
        result.message ||
          result.customerMessage ||
          "M-Pesa payment request sent. Complete the prompt on your phone, then use Refresh Subscription Status to verify it."
      );
    } catch (err) {
      setPaymentError(
        err instanceof Error
          ? err.message
          : "Something went wrong while starting payment."
      );
    } finally {
      setPaymentLoading(null);
    }
  }

  const now = new Date();

  const subscriptionIsValid =
    subscription?.status === "active" &&
    (
      !subscription.current_period_end ||
      new Date(subscription.current_period_end) > now
    );

  const currentPlan: Plan =
    subscriptionIsValid &&
    ["free", "pro", "business"].includes(subscription?.plan ?? "")
      ? subscription!.plan
      : "free";

  const currentLimits = limits[currentPlan];

  const usageItems = [
    {
      name: "Products",
      value: usage.products,
      limit: currentLimits.products,
    },
    {
      name: "Customers",
      value: usage.customers,
      limit: currentLimits.customers,
    },
    {
      name: "Sales this month",
      value: usage.sales,
      limit: currentLimits.sales,
    },
  ];

  function usagePercentage(value: number, limit: number) {
    if (!Number.isFinite(limit) || limit === 0) return 0;
    return Math.min((value / limit) * 100, 100);
  }

  function usageLabel(value: number, limit: number) {
    if (!Number.isFinite(limit)) {
      return `${value.toLocaleString("en-KE")} / Unlimited`;
    }

    return `${value.toLocaleString("en-KE")} / ${limit.toLocaleString("en-KE")}`;
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#f5f8f5",
        padding: "30px 16px",
        color: "#183b29",
      }}
    >
      <div
        style={{
          maxWidth: 1100,
          margin: "0 auto",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 15,
            flexWrap: "wrap",
            marginBottom: 25,
          }}
        >
          <div>
            <p
              style={{
                color: "#168348",
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: 1.5,
                marginBottom: 7,
              }}
            >
              MALIKEEP
            </p>

            <h1 style={{ fontSize: 28, margin: 0 }}>
              Subscription & Plans
            </h1>

            <p
              style={{
                color: "#718078",
                fontSize: 14,
                marginTop: 8,
              }}
            >
              Manage your business plan and subscription.
            </p>
          </div>

          <Link
            href="/dashboard"
            style={{
              textDecoration: "none",
              color: "#286b47",
              border: "1px solid #b9cdbf",
              padding: "10px 15px",
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 700,
              background: "white",
            }}
          >
            Back to Dashboard
          </Link>
        </div>

        {loading ? (
          <section style={panelStyle}>
            <p>Loading your subscription details...</p>
          </section>
        ) : error ? (
          <section
            style={{
              ...panelStyle,
              background: "#fff1f1",
              borderColor: "#f0caca",
              color: "#9c2929",
            }}
          >
            <strong>Unable to load subscription</strong>
            <p>{error}</p>
            <button
              type="button"
              onClick={loadSubscription}
              style={{
                padding: "10px 15px",
                border: "none",
                borderRadius: 8,
                background: "#286b47",
                color: "white",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Try Again
            </button>
          </section>
        ) : (
          <>
            <section style={panelStyle}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 15,
                }}
              >
                <div>
                  <p
                    style={{
                      color: "#718078",
                      fontSize: 12,
                      margin: 0,
                    }}
                  >
                    YOUR BUSINESS
                  </p>

                  <h2 style={{ fontSize: 21, margin: "7px 0" }}>
                    {businessName}
                  </h2>

                  <p
                    style={{
                      color: "#718078",
                      fontSize: 13,
                      margin: 0,
                    }}
                  >
                    Current subscription
                  </p>
                </div>

                <div
                  style={{
                    background: "#e5f3e9",
                    color: "#286b47",
                    padding: "10px 17px",
                    borderRadius: 10,
                    textAlign: "center",
                  }}
                >
                  <p
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      margin: 0,
                    }}
                  >
                    CURRENT PLAN
                  </p>

                  <strong
                    style={{
                      display: "block",
                      fontSize: 21,
                      marginTop: 4,
                      textTransform: "capitalize",
                    }}
                  >
                    {currentPlan}
                  </strong>

                  <span style={{ fontSize: 11 }}>
                    {subscription?.status || "Unknown"}
                  </span>
                </div>
              </div>

              {subscription?.current_period_end && (
                <p
                  style={{
                    color: "#718078",
                    fontSize: 12,
                    marginTop: 17,
                  }}
                >
                  Current period ends:{" "}
                  {new Date(
                    subscription.current_period_end
                  ).toLocaleDateString("en-KE")}
                </p>
              )}
            </section>

            <h2 style={{ fontSize: 21, margin: "30px 0 17px" }}>
              Subscription Usage
            </h2>

            <section style={panelStyle}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 17,
                }}
              >
                {usageItems.map((item) => {
                  const percentage = usagePercentage(
                    item.value,
                    item.limit
                  );

                  return (
                    <div
                      key={item.name}
                      style={{
                        border: "1px solid #e5ece6",
                        borderRadius: 10,
                        padding: 15,
                      }}
                    >
                      <p
                        style={{
                          color: "#718078",
                          fontSize: 12,
                          margin: 0,
                        }}
                      >
                        {item.name}
                      </p>

                      <strong
                        style={{
                          display: "block",
                          fontSize: 23,
                          margin: "8px 0",
                        }}
                      >
                        {usageLabel(item.value, item.limit)}
                      </strong>

                      <div
                        style={{
                          height: 7,
                          borderRadius: 10,
                          background: "#e8eee9",
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            height: "100%",
                            width: `${percentage}%`,
                            background:
                              percentage >= 90 ? "#d58b27" : "#168348",
                            borderRadius: 10,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {usageItems.some(
                (item) =>
                  Number.isFinite(item.limit) &&
                  item.value >= item.limit
              ) && (
                <div
                  style={{
                    background: "#fff5e9",
                    color: "#87531d",
                    padding: 14,
                    borderRadius: 9,
                    marginTop: 20,
                    fontSize: 13,
                    lineHeight: 1.7,
                  }}
                >
                  <strong>You&apos;ve reached a plan limit.</strong>
                  <p>
                    Upgrade your subscription to increase your available
                    business capacity.
                  </p>
                </div>
              )}
            </section>

            <h2 style={{ fontSize: 21, margin: "30px 0 17px" }}>
              Choose Your Plan
            </h2>

            <section style={panelStyle}>
              <h3 style={{ fontSize: 17, marginBottom: 8 }}>
                Pay securely with M-Pesa
              </h3>

              <p
                style={{
                  color: "#718078",
                  fontSize: 13,
                  lineHeight: 1.7,
                  marginBottom: 14,
                }}
              >
                Enter the phone number that should receive the M-Pesa payment
                prompt. Your paid plan will activate only after payment
                confirmation is verified.
              </p>

              <label
                htmlFor="mpesa-phone"
                style={{
                  display: "block",
                  fontSize: 13,
                  fontWeight: 700,
                  marginBottom: 7,
                }}
              >
                M-Pesa phone number
              </label>

              <input
                id="mpesa-phone"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="e.g. 07XXXXXXXX or 2547XXXXXXXX"
                style={{
                  width: "100%",
                  maxWidth: 430,
                  boxSizing: "border-box",
                  padding: 13,
                  border: "1px solid #ccd9ce",
                  borderRadius: 8,
                  fontSize: 15,
                }}
              />

              {paymentError && (
                <p
                  role="alert"
                  style={{
                    color: "#a12d2d",
                    background: "#fff1f1",
                    padding: 12,
                    borderRadius: 8,
                    marginTop: 13,
                    fontSize: 13,
                  }}
                >
                  {paymentError}
                </p>
              )}

              {paymentMessage && (
                <p
                  role="status"
                  style={{
                    color: "#176b3b",
                    background: "#eaf6ed",
                    padding: 12,
                    borderRadius: 8,
                    marginTop: 13,
                    fontSize: 13,
                    lineHeight: 1.7,
                  }}
                >
                  {paymentMessage}
                </p>
              )}
            </section>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                gap: 17,
              }}
            >
              {plans.map((plan) => {
                const isCurrent = currentPlan === plan.id;
                const isFree = plan.id === "free";
                const isBusy = paymentLoading !== null;

                return (
                  <article
                    key={plan.id}
                    style={{
                      background: "white",
                      border: isCurrent
                        ? "2px solid #286b47"
                        : "1px solid #e1e9e3",
                      borderRadius: 14,
                      padding: 21,
                      boxShadow: "0 4px 15px rgba(20,60,35,0.04)",
                    }}
                  >
                    {isCurrent && (
                      <span
                        style={{
                          display: "inline-block",
                          background: "#e5f3e9",
                          color: "#286b47",
                          padding: "5px 10px",
                          borderRadius: 20,
                          fontSize: 11,
                          fontWeight: 800,
                          marginBottom: 12,
                        }}
                      >
                        YOUR CURRENT PLAN
                      </span>
                    )}

                    <h3 style={{ fontSize: 23, fontWeight: 800 }}>
                      {plan.name}
                    </h3>

                    <div style={{ margin: "15px 0" }}>
                      <strong style={{ fontSize: 29 }}>
                        KES {plan.price.toLocaleString("en-KE")}
                      </strong>
                      <span style={{ color: "#718078", fontSize: 12 }}>
                        {" "}/ month
                      </span>
                    </div>

                    <p
                      style={{
                        color: "#718078",
                        fontSize: 13,
                        minHeight: 42,
                      }}
                    >
                      {plan.description}
                    </p>

                    <div
                      style={{
                        borderTop: "1px solid #e8eee9",
                        marginTop: 17,
                        paddingTop: 16,
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>
                        Plan features
                      </strong>

                      <ul
                        style={{
                          paddingLeft: 19,
                          marginTop: 12,
                          lineHeight: 2,
                          fontSize: 13,
                          color: "#53665a",
                        }}
                      >
                        {plan.features.map((feature) => (
                          <li key={feature}>{feature}</li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent || isFree || isBusy}
                      onClick={() => startMpesaPayment(plan.id)}
                      style={{
                        width: "100%",
                        padding: 13,
                        marginTop: 18,
                        border: "none",
                        borderRadius: 8,
                        background: isCurrent
                          ? "#e5f3e9"
                          : isFree
                            ? "#e9eeea"
                            : "#168348",
                        color: isCurrent
                          ? "#286b47"
                          : isFree
                            ? "#66736a"
                            : "white",
                        fontWeight: 800,
                        cursor:
                          isCurrent || isFree || isBusy
                            ? "not-allowed"
                            : "pointer",
                        opacity: isBusy && paymentLoading !== plan.id ? 0.6 : 1,
                      }}
                    >
                      {isCurrent
                        ? "Current Plan"
                        : isFree
                          ? "Free Plan"
                          : paymentLoading === plan.id
                            ? "Sending M-Pesa Prompt..."
                            : `Pay KES ${plan.price} with M-Pesa`}
                    </button>
                  </article>
                );
              })}
            </div>

            <section
              style={{
                ...panelStyle,
                marginTop: 25,
                fontSize: 13,
                color: "#718078",
                lineHeight: 1.8,
              }}
            >
              <strong style={{ color: "#183b29" }}>
                Secure M-Pesa payments
              </strong>

              <p>
                MALIKEEP checks payment confirmation before activating a paid
                subscription. A payment request alone does not activate a plan.
              </p>

              <button
                type="button"
                onClick={refreshSubscriptionStatus}
                disabled={refreshing}
                style={{
                  marginTop: 12,
                  padding: "10px 15px",
                  border: "1px solid #286b47",
                  borderRadius: 8,
                  background: refreshing ? "#e5f3e9" : "white",
                  color: "#286b47",
                  fontWeight: 700,
                  cursor: refreshing ? "wait" : "pointer",
                  opacity: refreshing ? 0.7 : 1,
                }}
              >
                {refreshing
                  ? "Checking payment status..."
                  : "Refresh Subscription Status"}
              </button>

              {refreshMessage && (
                <p
                  role="status"
                  style={{
                    marginTop: 12,
                    padding: 12,
                    borderRadius: 8,
                    background: "#eaf6ed",
                    color: "#176b3b",
                  }}
                >
                  {refreshMessage}
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
