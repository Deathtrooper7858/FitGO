import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import * as Sentry from "@sentry/nextjs";

export const revalidate = 60; // Cache for 60 seconds

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: squadId } = await params;
    if (!squadId) {
      return NextResponse.json({ members: [], error: "Missing squad ID" }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceKey || serviceKey === "your_service_role_key_here") {
      return NextResponse.json(
        { members: [], error: "API not configured" },
        { status: 503 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .rpc("get_squad_leaderboard", { p_squad_id: squadId });

    if (error) {
      console.error("Error fetching squad members:", error);
      return NextResponse.json({ members: [], error: error.message }, { status: 500 });
    }

    interface SquadMemberRow {
      user_id?: string;
      name?: string | null;
      avatar_url?: string | null;
      league_points?: number | null;
      current_streak?: number | null;
      name_color?: string | null;
      total_league_points?: number | null;
      role?: string | null;
      is_pro?: boolean | null;
      [key: string]: unknown;
    }

    const mappedMembers = ((data as SquadMemberRow[]) || []).map((m) => {
      let color = m.name_color?.trim() || null;
      if (color?.toLowerCase() === '#4c1d95') color = '#8B5CF6';
      if ((m.is_pro || ['owner', 'admin', 'super_admin', 'master', 'maestro'].includes(m.role || '')) && (!color || color === '')) {
        color = '#FFB800';
      }
      return { ...m, name_color: color };
    });

    return NextResponse.json({ members: mappedMembers });
  } catch (err) {
    Sentry.captureException(err);
    return NextResponse.json(
      { members: [], error: "Failed to fetch squad members" },
      { status: 500 }
    );
  }
}
