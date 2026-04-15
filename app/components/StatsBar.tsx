"use client";

export default function StatsBar({
  visible,
  total,
  withEmail,
  withInstagram,
}: {
  visible: number;
  total: number;
  withEmail: number;
  withInstagram: number;
}) {
  const pctEmail = visible > 0 ? Math.round((withEmail / visible) * 100) : 0;
  const pctIg = visible > 0 ? Math.round((withInstagram / visible) * 100) : 0;
  const label = visible === total ? `${total} leads` : `${visible} of ${total} leads`;
  return (
    <p className="text-sm text-gray-500">
      {label} · {withEmail} with email ({pctEmail}%) · {withInstagram} with Instagram ({pctIg}%)
    </p>
  );
}
