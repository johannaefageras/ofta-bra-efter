// The copy of a recipe photo that link previews and search engines get: a 1200 × 675 JPEG, cropped to
// 16:9 from the middle, next to the WebP copies in assets/recipes/ (29-shakshuka.png gets
// 29-shakshuka-share.jpg). tools/photos.mjs makes it; the sharing tags in base.njk (the `sharePhoto`
// filter) and the recipe's structured data (lib/recipes.js) point at it, so a preview never fetches an
// original of several MB. Anything that isn't a PNG has no copy and is shared as it is, without a size.
export const sharePhotoSize = { width: 1200, height: 675 };

export const sharePhotoName = (image) => image.replace(/\.png$/, "-share.jpg");

// {path, width, height, type, alt}, the shape of site.socialImage.
export function sharePhoto(image, alt) {
  const photo = /\.png$/.test(image ?? "")
    ? { path: sharePhotoName(image), ...sharePhotoSize, type: "image/jpeg" }
    : { path: image };
  return { ...photo, alt };
}
