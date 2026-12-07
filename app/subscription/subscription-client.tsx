"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SkillSwapLogo } from "@/components/skill-swap-logo";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";

const plans = [
  {
    name: "Community",
    price: "Free",
    summary: "The complete core skill-swap experience.",
    features: ["Discover skills and members", "Create and manage listings", "Request, schedule, and review swaps"],
  },
  {
    name: "Plus",
    price: "Proposed ₱149 / month",
    summary: "For members who want more tools to grow their exchanges.",
    features: ["Expanded activity analytics", "Saved searches and alerts", "Calendar integration", "More listing capacity"],
  },
  {
    name: "Pro",
    price: "Proposed ₱399 / month",
    summary: "For members who share skills regularly.",
    features: ["Advanced availability and scheduling", "Unlimited listing capacity", "Analytics export", "Profile customization"],
  },
];

export default function SubscriptionClient() {
  const { user, loading } = useAuth();
  const { theme } = useTheme();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, router, user]);

  if (loading || !user) {
    return <main className="dashboard-loading" role="status"><span className="loading-indicator" /><span>Loading membership preview</span></main>;
  }

  return (
    <main className="dashboard-shell subscription-shell" data-theme={theme}>
      <header className="dashboard-header">
        <Link className="dashboard-brand" href="/dashboard"><SkillSwapLogo /></Link>
        <Link className="back-link" href="/dashboard">← Back to dashboard</Link>
      </header>
      <section className="subscription-main">
        <div className="subscription-heading">
          <p className="dashboard-eyebrow">MEMBERSHIP PREVIEW</p>
          <h1>Subscription tiers are coming soon</h1>
          <p>We’re exploring optional membership plans. Skill swaps remain cashless, and the current core experience stays available to everyone.</p>
        </div>

        <p className="dashboard-message dashboard-notice" role="status">
          Preview only: subscriptions and tier limits are not active. No payments are accepted on this page.
        </p>

        <div className="subscription-plan-grid">
          {plans.map((plan, index) => (
            <article className={`subscription-plan-card${index === 1 ? " featured" : ""}`} key={plan.name}>
              <p className="dashboard-eyebrow">{index === 0 ? "AVAILABLE NOW" : "PROPOSED"}</p>
              <h2>{plan.name}</h2>
              <p className="subscription-price">{plan.price}</p>
              <p className="subscription-plan-summary">{plan.summary}</p>
              <ul>{plan.features.map((feature) => <li key={feature}>{feature}</li>)}</ul>
            </article>
          ))}
        </div>

        <aside className="subscription-notice">
          <h2>Why this is only a preview</h2>
          <p>Payment providers may require a registered business and verification before accepting live payments. We’ll enable subscriptions only after the business and payment setup is ready.</p>
          <Link className="subscription-related-link" href="/rankings">Explore community rankings and profile boosts</Link>
        </aside>
      </section>
    </main>
  );
}
