interface ProfileAvatarProps {
  name: string;
  photoURL?: string | null;
  className: string;
}

export function ProfileAvatar({ name, photoURL, className }: ProfileAvatarProps) {
  return (
    <span
      className={className}
      role={photoURL ? "img" : undefined}
      aria-label={photoURL ? `${name}'s profile picture` : undefined}
      aria-hidden={photoURL ? undefined : true}
    >
      {photoURL
        // Avatar sources can come from Firebase Storage or an OAuth provider.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photoURL} alt="" className="profile-avatar-image" />
        : (name.trim().charAt(0) || "?").toUpperCase()}
    </span>
  );
}
