import type { OutreachStatus } from "./db";

export const OUTREACH_STATUS_OPTIONS: OutreachStatus[] = [
  "new",
  "qualified",
  "to_contact",
  "dm_sent",
  "email_sent",
  "responded",
  "call_booked",
  "converted",
  "rejected",
  "not_now",
  "follow_up",
  "inactive",
  "dead",
];

export const OUTREACH_STATUS_LABEL: Record<OutreachStatus, string> = {
  new: "New",
  qualified: "Qualified",
  to_contact: "To Contact",
  dm_sent: "DM Sent",
  email_sent: "Email Sent",
  responded: "Responded",
  call_booked: "Call Booked",
  converted: "Converted",
  rejected: "Rejected",
  not_now: "Not Now",
  follow_up: "Follow Up",
  inactive: "Inactive",
  dead: "Dead",
};

export const OUTREACH_STATUS_BADGE: Record<OutreachStatus, string> = {
  new: "bg-gray-100 text-gray-600",
  qualified: "bg-purple-100 text-purple-700",
  to_contact: "bg-indigo-100 text-indigo-700",
  dm_sent: "bg-blue-100 text-blue-700",
  email_sent: "bg-sky-100 text-sky-700",
  responded: "bg-emerald-100 text-emerald-700",
  call_booked: "bg-amber-100 text-amber-700",
  converted: "bg-green-200 text-green-800 font-bold",
  rejected: "bg-red-100 text-red-600",
  not_now: "bg-yellow-100 text-yellow-700",
  follow_up: "bg-orange-100 text-orange-700",
  inactive: "bg-red-50 text-red-700 border border-red-200",
  dead: "bg-gray-200 text-gray-500",
};

export const EVENT_TYPE_BADGE: Record<string, string> = {
  qualified: "bg-purple-100 text-purple-700",
  dm_sent: "bg-blue-100 text-blue-700",
  email_sent: "bg-sky-100 text-sky-700",
  linkedin_sent: "bg-indigo-100 text-indigo-700",
  response_received: "bg-emerald-100 text-emerald-700",
  call_booked: "bg-amber-100 text-amber-700",
  call_done: "bg-amber-200 text-amber-800",
  converted: "bg-green-200 text-green-800",
  rejected: "bg-red-100 text-red-600",
  follow_up_scheduled: "bg-orange-100 text-orange-700",
  follow_up_sent: "bg-orange-200 text-orange-800",
  note: "bg-gray-100 text-gray-600",
};
