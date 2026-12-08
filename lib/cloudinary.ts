export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;
export const IMAGE_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export async function uploadImageToCloudinary(file: File): Promise<string> {
  if (!IMAGE_UPLOAD_TYPES.some((type) => type === file.type)) {
    throw new Error("Choose a JPEG, PNG, or WebP image.");
  }
  if (file.size === 0 || file.size > MAX_IMAGE_UPLOAD_BYTES) {
    throw new Error("Choose an image up to 5 MiB.");
  }

  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
  if (!cloudName || !uploadPreset) {
    throw new Error(
      "Cloudinary upload is not configured. Set NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME and NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET in Vercel Project Settings → Environment Variables, then redeploy.",
    );
  }

  const uploadData = new FormData();
  uploadData.set("file", file);
  uploadData.set("upload_preset", uploadPreset);
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
    { method: "POST", body: uploadData },
  );
  const result: unknown = await response.json();
  const secureURL = typeof result === "object" && result !== null
    && "secure_url" in result && typeof result.secure_url === "string"
    ? result.secure_url : null;
  const cloudinaryError = typeof result === "object" && result !== null
    && "error" in result && typeof result.error === "object" && result.error !== null
    && "message" in result.error && typeof result.error.message === "string"
    ? result.error.message : "Cloudinary could not upload this image.";
  if (!response.ok || !secureURL) throw new Error(cloudinaryError);

  let uploadedURL: URL;
  try {
    uploadedURL = new URL(secureURL);
  } catch {
    throw new Error("Cloudinary returned an invalid image URL.");
  }
  if (
    uploadedURL.protocol !== "https:"
    || uploadedURL.hostname !== "res.cloudinary.com"
    || !/^\/[^/]+\/image\/upload\//.test(uploadedURL.pathname)
  ) {
    throw new Error("Cloudinary returned an invalid image URL.");
  }
  return uploadedURL.toString();
}
