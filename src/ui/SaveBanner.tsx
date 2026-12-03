import { useEffect, useState } from 'preact/hooks';
import { getSaveNotice, subscribeSaveNotice } from './saveNotice.ts';

export function SaveBanner() {
  const [notice, setNotice] = useState<string | null>(getSaveNotice());
  useEffect(() => subscribeSaveNotice(() => setNotice(getSaveNotice())), []);
  if (notice === null) return null;
  return (
    <p className="save-banner" role="status">
      {notice}
    </p>
  );
}
