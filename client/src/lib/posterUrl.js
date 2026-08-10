export const resolvePosterUrl = (path, imageBaseUrl) => {
  if (!path) return null;
  if (path.startsWith('/community-screening-placeholder')) return path;
  return imageBaseUrl + path;
};
