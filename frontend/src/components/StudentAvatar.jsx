import React, { useEffect, useState } from "react";

/**
 * Derive up to 2 uppercase initials from a student's name.
 * @param {string} name
 * @returns {string}
 */
function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Circular 36x36px (default) student profile avatar with initials fallback.
 */
export default function StudentAvatar({
  name = "",
  photoUrl = "",
  size = 36,
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  const showImage = Boolean(photoUrl && !imgFailed);

  return (
    <span
      className="student-avatar-wrap"
      style={{ width: `${size}px`, height: `${size}px` }}
      title={name}
    >
      {showImage ? (
        <img
          src={photoUrl}
          alt={name || "Student avatar"}
          className="student-avatar-img"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="student-avatar-fallback" aria-hidden="true">
          {getInitials(name)}
        </span>
      )}
    </span>
  );
}
