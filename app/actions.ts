"use server";

import {
  deleteLeadById,
  getDistinctNiches,
  getLeads,
  getStats,
  updateLeadNotes,
  updateLeadStatus,
  type Lead,
  type Stats,
} from "@/lib/db";

export interface ActionFilters {
  niche?: string;
  status?: string;
  hasEmail?: boolean;
  hasInstagram?: boolean;
  search?: string;
}

export async function getFilteredLeads(filters: ActionFilters): Promise<Lead[]> {
  const leads = await getLeads({
    niche: filters.niche,
    status: filters.status,
    hasEmail: filters.hasEmail,
    hasInstagram: filters.hasInstagram,
  });
  if (filters.search && filters.search.trim()) {
    const q = filters.search.toLowerCase();
    return leads.filter((l) => l.channel_name.toLowerCase().includes(q));
  }
  return leads;
}

export async function updateStatus(id: number, status: string): Promise<void> {
  await updateLeadStatus(id, status);
}

export async function updateNotes(id: number, notes: string): Promise<void> {
  await updateLeadNotes(id, notes);
}

export async function removeLead(id: number): Promise<void> {
  await deleteLeadById(id);
}

export async function fetchStats(): Promise<Stats> {
  return await getStats();
}

export async function fetchNiches(): Promise<string[]> {
  return await getDistinctNiches();
}
