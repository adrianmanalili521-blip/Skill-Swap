import Image from "next/image";

const CATEGORY_ART: Record<string, string> = {
  "art & design": "/skill-categories/art-design.svg",
  business: "/skill-categories/business.svg",
  cooking: "/skill-categories/cooking.svg",
  crafts: "/skill-categories/crafts.svg",
  language: "/skill-categories/language.svg",
  music: "/skill-categories/music.svg",
  technology: "/skill-categories/technology.svg",
  wellness: "/skill-categories/wellness.svg",
  other: "/skill-categories/other.svg",
};

function isCloudinaryImageURL(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === "res.cloudinary.com"
      && /^\/[^/]+\/image\/upload\//.test(url.pathname);
  } catch {
    return false;
  }
}

export function SkillListingImage({
  category,
  title,
  imageURL,
}: {
  category: string;
  title: string;
  imageURL?: string | null;
}) {
  const uploadedImageURL = isCloudinaryImageURL(imageURL) ? imageURL : null;
  const artwork = CATEGORY_ART[category.trim().toLowerCase()] ?? CATEGORY_ART.other;

  return (
    <div className="skill-listing-image">
      <Image
        src={uploadedImageURL ?? artwork}
        alt={uploadedImageURL ? `Listing image for ${title}` : `Illustration for ${category} skills`}
        fill
        sizes="(max-width: 640px) 100vw, (max-width: 820px) 50vw, 33vw"
        className="skill-listing-image-asset"
      />
    </div>
  );
}
