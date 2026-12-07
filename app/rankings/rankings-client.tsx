"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CommunityRankings } from "@/app/dashboard/enhancement-panels";
import { SkillSwapLogo } from "@/components/skill-swap-logo";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";

export default function RankingsClient() {
  const { user, loading } = useAuth();
  const { theme } = useTheme();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, router, user]);

  if (loading || !user) {
    return <main className="dashboard-loading" role="status"><span className="loading-indicator" /><span>Loading community rankings</span></main>;
  }

  return (
    <main className="dashboard-shell subscription-shell" data-theme={theme}>
      <header className="dashboard-header">
        <Link className="dashboard-brand" href="/dashboard"><SkillSwapLogo /></Link>
        <Link className="back-link" href="/dashboard">← Back to dashboard</Link>
      </header>
      <section className="subscription-main">
        <div className="subscription-heading">
          <p className="dashboard-eyebrow">COMMUNITY VISIBILITY</p>
          <h1>Rankings & profile boosts</h1>
          <p>Celebrate members who help the community thrive and preview upcoming ways to increase your profile’s visibility.</p>
        </div>

        <p className="dashboard-message dashboard-notice" role="status">
          Profile boosts are coming soon. No payments are accepted here, and current rankings are earned through community activity.
        </p>

        <div className="rankings-boost-grid">
          <CommunityRankings />
          <article className="dashboard-card profile-boost-preview">
            <p className="dashboard-eyebrow">PAID VISIBILITY · COMING SOON</p>
            <h2>Boost your profile</h2>
            <p>We’re exploring optional paid boosts that could give your profile and skill listings more visibility in discovery.</p>
            <ul>
              <li>Prominent placement for a defined period</li>
              <li>Clear pricing and boost duration before launch</li>
              <li>Community rankings remain based on completed exchanges and reviews</li>
            </ul>
            <p className="boost-preview-note">Boosting is not available yet. There is no checkout or payment on this page.</p>
          </article>
        </div>

        <aside className="subscription-notice">
          <h2>Want to see the membership plans?</h2>
          <p>Plan tiers are also a preview only; no subscriptions or payments are active.</p>
          <Link className="subscription-related-link" href="/subscription">View membership plans</Link>
        </aside>
      </section>
    </main>
  );
}
