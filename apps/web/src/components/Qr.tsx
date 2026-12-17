// QR code for the kiosk URL, drawn locally as SVG with the `qrcode` package (no network).
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

export function Qr({ url, className = '' }: { url: string; className?: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#111111', light: '#ffffff' } })
      .then((s) => alive && setSvg(s))
      .catch((err: unknown) => alive && setError((err as Error).message));
    return () => {
      alive = false;
    };
  }, [url]);

  if (error) return <p className="text-vermilion">Could not draw the QR code: {error}</p>;
  if (!svg) return <div aria-hidden="true" className={`aspect-square animate-pulse bg-rule/60 ${className}`} />;
  return (
    <div
      role="img"
      aria-label={`QR code for ${url}`}
      className={`aspect-square border-2 border-ink bg-paper [&>svg]:size-full ${className}`}
      // Generated locally from our own URL by the qrcode library; contains only SVG paths.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
