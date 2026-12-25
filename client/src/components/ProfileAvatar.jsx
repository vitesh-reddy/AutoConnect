import { useEffect, useState } from 'react';
import { getAvatarTone, getInitials } from '../utils/avatar.js';

export default function ProfileAvatar({ name = '', src = '', size = 'md', className = '' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const dims =
    size === 'lg'
      ? 'h-11 w-11 text-sm'
      : size === 'sm'
        ? 'h-8 w-8 text-[11px]'
        : 'h-10 w-10 text-xs';

  const tone = getAvatarTone(name || src);
  const showImg = Boolean(src && !failed);

  if (showImg) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${dims} shrink-0 rounded-full object-cover ring-1 ring-line ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dims} ${tone} inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-tight ring-1 ring-inset ring-black/5 dark:ring-white/10 ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}
