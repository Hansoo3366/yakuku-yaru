/** KBO 은퇴 선수 기록 페이지(/Record/Retire/Hitter.aspx 등)에서 사진과 마지막 등번호를 읽는다. */
export function parseRetireProfileHtml(html: string) {
  const imageMatch = html.match(
    /<img[^>]*id="[^"]*imgProgile"[^>]*src="([^"]+)"/i,
  );
  const backNumberMatch = html.match(/lblBackNo"[^>]*>\s*No\.?\s*(\d{1,3})/i);
  const rawImage = imageMatch?.[1] ?? null;
  const profileImageUrl =
    rawImage && !rawImage.includes('no-Image')
      ? rawImage.startsWith('//')
        ? `https:${rawImage}`
        : rawImage
      : null;

  return {
    profileImageUrl:
      profileImageUrl && /^https:\/\//.test(profileImageUrl)
        ? profileImageUrl
        : null,
    backNumber: backNumberMatch?.[1] ?? null,
  };
}
