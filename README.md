# Skill Swap

Skill Swap is a cashless community marketplace where people share what they can teach and find skills they want to learn.

## Current Features

- Firebase Authentication with email/password and Google sign-in.
- Authenticated landing page at `/dashboard`; signed-out users are redirected to sign-in.
- Editable member profiles with display names, bios, skill tags, learning goals, and profile pictures.
- Profile pictures and optional skill listing covers upload directly to Cloudinary through an unsigned upload preset; the image URL is saved to the corresponding Firestore document. Listings without a cover use original category illustrations, with custom categories falling back to the general illustration.
- Public member profile pages linked from skill listings.
- Skill listing creation, editing, pausing, resuming, and deletion.
- A `/subscription` preview of proposed Community, Plus, and Pro tiers; plans are not active and do not limit current features.
- A `/rankings` page with a live community leaderboard and a coming-soon preview of paid profile boosts; no payments are accepted.
- Skill discovery with keyword and category filters.
- Sorted 12-item discovery pages, including popularity sorting based on trusted request counters.
- Swap requests from discovery listings, with received/sent request views and accept, decline, and cancel actions. Recipients select one of the requester's active listings when accepting.
- Exchange scheduling and participant-only real-time chat after a request is accepted.
- Exchange completion and one immutable 1–5 star review per participant, with trusted aggregate ratings.
- Private JPEG, PNG, and PDF identity-document upload with administrator review, audit logging, and evidence deletion after review.
- Community member rankings based on completed exchanges and review rating; paid boosts do not affect rank.
- Real-time in-app notifications for new swap requests and accepted or declined requests, with unread counts and read controls.
- Personal analytics for members and platform activity analytics for admins, including six-month trends and category breakdowns.
- A protected admin workspace with user suspension and role management, skill-listing moderation, pending swap cancellation, custom category management, member reports, notifications, CSV analytics, and append-only administrative audit logs.
- Light/dark mode with per-device and per-account preference persistence.
- User profile documents stored at `users/{uid}` in Cloud Firestore.
- Firestore rules and composite indexes defined in `firestore.rules` and `firestore.indexes.json`.
- Firebase Storage rules in `storage.rules` and trusted counter/rating triggers in `functions/`.

The profile's `skillsOffered` and `learningGoals` fields are arrays edited as comma-separated text. They are profile tags, separate from full skill listing records.

## Prerequisites

- Node.js and npm (Node.js 22 for the Cloud Functions package).
- A Firebase project with a Web app registered.
- Firebase Authentication providers enabled for the sign-in methods you plan to use.
- A default Cloud Firestore database created in the same project.
- Firebase Storage enabled for the project.
- A Firebase billing plan that supports Cloud Functions v2.

## Local Setup

1. Install dependencies:

   ```bash
   npm install
   npm --prefix functions install
   ```

2. Create `.env.local` in the repository root with the Firebase Web app configuration:

   ```dotenv
   NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id
   NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=your_cloud_name
   NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET=your_unsigned_upload_preset
   ```

   Copy Firebase values from Firebase Console → Project settings → General → Your apps. For profile pictures and optional listing covers, create an unsigned upload preset in Cloudinary and add its name and your Cloudinary cloud name. Restrict the preset to images and set the size limit to 5 MiB. These values are public configuration; never put a Cloudinary API secret in a `NEXT_PUBLIC_` variable. Do not commit `.env.local`. Firebase values are Web app settings, not service-account credentials.

   For a Vercel deployment, add `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` and `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` under Project Settings → Environment Variables for the environments you deploy (Production, Preview, or Development), then redeploy. `NEXT_PUBLIC_` values are included in the client bundle at build time.

3. Ensure the Firebase CLI project selected in `.firebaserc` is the same project used by `NEXT_PUBLIC_FIREBASE_PROJECT_ID`.

4. In Firebase Console, enable Email/Password and, if desired, Google under Authentication → Sign-in method. For local Google sign-in, authorize `localhost` in Authentication settings.

5. Create the `(default)` Firestore database. `firebase.json` specifies `nam5` (United States multi-region) for database creation. Firestore database location cannot be changed after creation.

6. Log in to Firebase CLI and deploy Firestore rules and indexes:

   ```bash
   npx firebase-tools login
   npx firebase-tools deploy --only firestore:rules,firestore:indexes --project your_project_id
   ```

   Deploying Firestore rules separately avoids making this step depend on Firebase Storage being initialized. Wait for any new composite indexes to finish building before testing queries that need them.

7. Firebase Storage is used for private identity documents, not profile pictures. To enable identity verification, initialize the default Storage bucket in Firebase Console first, then deploy its rules:

   ```bash
   npx firebase-tools deploy --only storage --project your_project_id
   ```

   If Storage is not set up, skip this step; profile picture uploads use Cloudinary. Cloud Functions v2 also require a Firebase billing plan that supports them. Deploy functions separately when ready:

   ```bash
   npx firebase-tools deploy --only functions --project your_project_id
   ```

8. Start the development server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

9. Configure Storage CORS to allow the app's origin if administrators cannot securely download evidence via Firebase Storage's authenticated `getBlob` API. Identity documents are never given public download URLs.

   Existing users, skills, swaps, and reports need no migration. Existing users may lack the new backend-managed counters; backfill those fields from trusted historical data before treating the leaderboard as complete. On the admin Categories page, use **Import legacy** to backfill existing approved category requests into the managed category catalog; new approvals create catalog entries automatically.

## Membership tiers (preview)

The `/subscription` page is informational only. Community, Plus, and Pro are proposed concepts and prices; no payment is accepted, no subscription is recorded, and existing listing and exchange features are not restricted. Gateway integration is deferred until the business and merchant account requirements are understood.

## Rankings and profile boosts

The `/rankings` page shows the current top exchange partners, ranked by backend-managed completed-exchange counts and review ratings. The dashboard profile view also includes the leaderboard. Profile boosting is only a preview: paid boosts, pricing, checkout, and boost records are not active. Future paid promotion is intended to affect profile/listing visibility only, not community rank.

## Authentication and Dashboard Flow

- New users register from `/` with a display name, email, and password, or use Google sign-in.
- On successful authentication, the app ensures a matching `users/{uid}` Firestore document exists. Members go to `/dashboard`; administrators are routed to `/admin`.
- The dashboard provides discovery, listing management, swap requests, analytics, scheduling, and profile views. Discovery filters active listings by keyword or category and supports sorting and 12-item pages. Users can request a swap from a listing, view requests they sent or received, accept/decline incoming requests, and cancel pending outgoing requests. Accepted swaps support one-time date/time proposals with online or onsite details and private chat; either participant can mark completion and submit one review.
- Users can open `/account` from the account control in the header to edit their display name, bio, skill tags, learning goals, and profile picture. Display names are synchronized with Firebase Authentication. Profile photos and optional listing covers are uploaded to Cloudinary; add the cloud name and unsigned upload preset to `.env.local` before using this feature. Listings without uploaded covers display category artwork.
- Members can open `/rankings` from the dashboard navigation to view the live leaderboard and read about planned profile boosts. Boosting and all payments remain unavailable until explicitly launched.
- Identity documents are held in a private Storage path, readable only by the owner and an active admin. Administrators decide from `/admin` and the app deletes the evidence after review. Configure and publish the Storage rules before enabling uploads. Establish your retention and privacy policy before production use.
- Listing owners can create, edit, pause, resume, and delete their skill listings. Selecting an owner opens their public profile.
- Theme preference is stored locally and, when signed in, synced to `users/{uid}.theme`.
- Administrators do not use member discovery; signed-in admins are routed to the dedicated `/admin` operations portal.
- Direct visits to `/admin` are verified by a server route using the Firebase ID token and signed-in user's Firestore role; Firestore Security Rules separately enforce authorization for every privileged read and write.
- The first administrator must be bootstrapped by a trusted project owner in Firebase Console by setting `users/{uid}.role` to `admin` and `status` to `active`. Other active administrators can grant or remove administrator roles for other accounts; those changes are logged.
- Member reports are available from public member profiles and skill discovery cards. Reports, custom categories, and administrator actions use the `reports`, `categories`, and `adminActivityLogs` collections documented in `firestore-schema.md`.
- Signing out returns the user to `/`. Direct visits to `/dashboard` require an authenticated Firebase user.

If signup succeeds but the profile write fails, the Auth account may still exist. Try signing in with that account after Firestore is available rather than registering again.

## Project Layout

- `app/page.tsx` — sign-in and registration screen.
- `app/dashboard/page.tsx` and `app/dashboard/sprint-two-workspace.tsx` — authenticated member dashboard.
- `app/rankings/page.tsx` and `app/rankings/rankings-client.tsx` — community leaderboard and profile-boost preview.
- `app/subscription/page.tsx` and `app/subscription/subscription-client.tsx` — membership tier preview.
- `app/account/page.tsx` — account settings and profile editing.
- `app/admin/page.tsx` and `app/admin/admin-dashboard.tsx` — protected administrator portal.
- `app/profile/[userId]/page.tsx` — public member profile.
- `app/report/[targetType]/[targetId]/page.tsx` — member/listing report form.
- `app/api/admin/verify/route.ts` — server-side administrator role verification.
- `components/profile-avatar.tsx` — shared profile photo/initial avatar.
- `components/skill-listing-image.tsx` — shared listing cover and category-art fallback.
- `lib/auth-context.tsx` — Firebase Auth context and initial user profile creation.
- `lib/cloudinary.ts` — shared validated image-upload helper.
- `lib/firebase.ts` — Firebase client initialization.
- `lib/auth-errors.ts` — user-facing Firebase error messages.
- `lib/theme-context.tsx` — theme preference and synchronization.
- `firestore-schema.md` — Firestore collections, fields, and data-flow notes.
- `firestore.rules` — Firestore access rules.
- `firestore.indexes.json` — composite indexes for application queries.
- `storage.rules` — private identity-document access and upload restrictions.
- `functions/src/index.ts` — trusted request, exchange, and rating aggregates.
- `functions/package.json` — separate Cloud Functions dependencies and build script.

## Development Checks

Run from the repository root:

```bash
npm run lint
npm run build
```

Build Firebase Functions separately when their source changes:

```bash
npm --prefix functions run build
```