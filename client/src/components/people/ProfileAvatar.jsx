import { useEffect, useState } from 'react';
import { getInitials } from '../../lib/avatar.js';

/** The photo, or initials when there is none or it does not load. It has no alt text: the name is always beside it. */
export default function ProfileAvatar({ name = '', src = '' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  if (src && !failed) {
    return (
      <img
        className="face"
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="face" aria-hidden="true">
      {getInitials(name)}
    </span>
  );
}
