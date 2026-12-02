"use client";

import { useEffect, useState, type FormEvent, type ChangeEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { updateProfile } from "firebase/auth";
import { doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import { ProfileAvatar } from "@/components/profile-avatar";
import { SkillSwapLogo } from "@/components/skill-swap-logo";
import { useAuth } from "@/lib/auth-context";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/lib/theme-context";

interface AccountProfile {
  displayName?: string;
  photoURL?: string | null;
  bio?: string;
  skillsOffered?: string[];
  learningGoals?: string[];
  role?: string;
}

const MAX_PROFILE_PICTURE_SIZE = 5 * 1024 * 1024;
const PROFILE_PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function parseList(value: string) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export default function AccountPage() {
  const { user, loading } = useAuth();
  const { theme } = useTheme();
  const router = useRouter();
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [skillsText, setSkillsText] = useState("");
  const [goalsText, setGoalsText] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/");
      return;
    }

    const currentUser = user;
    let active = true;
    async function loadProfile() {
      setLoadingProfile(true);
      setError(null);
      try {
        const snapshot = await getDoc(doc(db, "users", currentUser.uid));
        if (!snapshot.exists()) throw new Error("Your profile could not be found.");
        if (!active) return;
        const account = snapshot.data() as AccountProfile;
        setProfile(account);
        setDisplayName(account.displayName ?? currentUser.displayName ?? "");
        setBio(account.bio ?? "");
        setSkillsText((account.skillsOffered ?? []).join(", "));
        setGoalsText((account.learningGoals ?? []).join(", "));
      } catch (loadError) {
        if (active) setError(getAuthErrorMessage(loadError));
      } finally {
        if (active) setLoadingProfile(false);
      }
    }

    void loadProfile();
    return () => { active = false; };
  }, [loading, router, user]);

  function chooseProfilePicture(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    setError(null);
    if (!file) {
      setPhotoFile(null);
      return;
    }
    if (!PROFILE_PICTURE_TYPES.includes(file.type)) {
      setPhotoFile(null);
      setError("Choose a JPEG, PNG, or WebP image.");
      event.currentTarget.value = "";
      return;
    }
    if (file.size === 0 || file.size > MAX_PROFILE_PICTURE_SIZE) {
      setPhotoFile(null);
      setError("Choose an image smaller than 5 MB.");
      event.currentTarget.value = "";
      return;
    }
    setPhotoFile(file);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !profile) return;

    const name = displayName.trim();
    const skillsOffered = parseList(skillsText);
    const learningGoals = parseList(goalsText);
    if (name.length < 2 || name.length > 100) {
      setError("Your display name must be between 2 and 100 characters.");
      return;
    }
    if (skillsOffered.length > 50 || learningGoals.length > 50) {
      setError("Each skills list can contain up to 50 entries.");
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      let photoURL = profile.photoURL ?? user.photoURL;
      if (photoFile) {
        const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
        const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
        if (!cloudName || !uploadPreset) {
          throw new Error("Add the Cloudinary cloud name and unsigned upload preset to .env.local.");
        }

        const uploadData = new FormData();
        uploadData.set("file", photoFile);
        uploadData.set("upload_preset", uploadPreset);
        const uploadResponse = await fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
          { method: "POST", body: uploadData },
        );
        const uploadResult: unknown = await uploadResponse.json();
        const uploadedPhotoURL = typeof uploadResult === "object" && uploadResult !== null
          && "secure_url" in uploadResult && typeof uploadResult.secure_url === "string"
          ? uploadResult.secure_url : null;
        const cloudinaryError = typeof uploadResult === "object" && uploadResult !== null
          && "error" in uploadResult && typeof uploadResult.error === "object" && uploadResult.error !== null
          && "message" in uploadResult.error && typeof uploadResult.error.message === "string"
          ? uploadResult.error.message : "Cloudinary could not upload this picture.";
        if (!uploadResponse.ok || !uploadedPhotoURL) throw new Error(cloudinaryError);
        photoURL = uploadedPhotoURL;
      }

      await updateDoc(doc(db, "users", user.uid), {
        displayName: name,
        photoURL: photoURL ?? null,
        bio: bio.trim(),
        skillsOffered,
        learningGoals,
        updatedAt: serverTimestamp(),
      });
      const authenticatedUser = auth.currentUser;
      if (authenticatedUser?.uid === user.uid) {
        await updateProfile(authenticatedUser, { displayName: name, photoURL: photoURL ?? null });
      }

      setProfile({ ...profile, displayName: name, photoURL, bio: bio.trim(), skillsOffered, learningGoals });
      setPhotoFile(null);
      setNotice("Profile saved.");
    } catch (saveError) {
      setError(getAuthErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  const returnPath = profile?.role === "admin" ? "/admin" : "/dashboard";
  const activePhoto = profile?.photoURL ?? user?.photoURL;

  if (loading || !user || loadingProfile) {
    return <main className="dashboard-loading" role="status"><span className="loading-indicator" /><span>Loading account settings</span></main>;
  }

  return (
    <main className="dashboard-shell account-shell" data-theme={theme}>
      <header className="dashboard-header">
        <Link className="dashboard-brand" href={returnPath}><SkillSwapLogo /></Link>
        <Link className="back-link" href={returnPath}>Back to {profile?.role === "admin" ? "admin portal" : "dashboard"}</Link>
      </header>
      <section className="account-settings">
        <p className="dashboard-eyebrow">ACCOUNT SETTINGS</p>
        <h1>Edit your profile</h1>
        <p className="account-settings-intro">Update how other Skill Swap members see you.</p>
        {error && <p className="dashboard-message dashboard-error" role="alert">{error}</p>}
        {notice && <p className="dashboard-message dashboard-notice" role="status">{notice}</p>}

        <form className="account-settings-card" onSubmit={(event) => void saveProfile(event)}>
          <div className="account-picture-control">
            <ProfileAvatar
              name={displayName || user.displayName || "Member"}
              photoURL={activePhoto}
              className="profile-avatar account-avatar"
            />
            <label className="secondary-action account-picture-label">
              Change profile picture
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={chooseProfilePicture}
                disabled={saving}
              />
            </label>
            <small>{photoFile ? `${photoFile.name} selected` : "JPEG, PNG, or WebP · up to 5 MB"}</small>
          </div>
          <label className="dashboard-field">
            <span>Username / display name</span>
            <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={100} required />
          </label>
          <label className="dashboard-field">
            <span>Bio</span>
            <textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={280} rows={4} placeholder="What do you enjoy teaching or learning?" />
          </label>
          <label className="dashboard-field">
            <span>Skills you can teach <small>Separate with commas</small></span>
            <input value={skillsText} onChange={(event) => setSkillsText(event.target.value)} placeholder="Guitar, Excel, Spanish" />
          </label>
          <label className="dashboard-field">
            <span>Skills you want to learn <small>Separate with commas</small></span>
            <input value={goalsText} onChange={(event) => setGoalsText(event.target.value)} placeholder="Pottery, public speaking" />
          </label>
          <button className="primary-action profile-save" type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save profile"}
          </button>
        </form>
      </section>
    </main>
  );
}
