"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function Nav() {
  const pathname = usePathname();
  const isDashboard = pathname === "/";
  const isLeads = pathname.startsWith("/leads");

  return (
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
        <Link href="/" className="text-sm font-bold text-gray-900">
          RepackIt
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link
            href="/"
            className={
              isDashboard
                ? "font-medium text-gray-900"
                : "text-gray-500 hover:text-gray-900"
            }
          >
            Dashboard
          </Link>
          <Link
            href="/leads"
            className={
              isLeads
                ? "font-medium text-gray-900"
                : "text-gray-500 hover:text-gray-900"
            }
          >
            Leads
          </Link>
        </nav>
      </div>
    </header>
  );
}
