import type { PageLoad } from "./$types";
import { apiUrl } from "$lib/api";

type TournamentEventListResponse = {
  items?: Array<{
    id: number;
    slug?: string;
    code: string;
    name: string;
    format: string;
    eventMode?: string;
    playoffFormat?: string;
    regularSeasonFormat?: string;
    totalTeams: number;
    totalRounds: number;
    eventDate: string;
    status: string;
    createdByTelegramUserId: string;
  }>;
};

export const load: PageLoad = async ({ fetch, parent }) => {
  const { heroes } = await parent();
  const response = await fetch(apiUrl("/events?limit=50")).catch(() => null);

  if (!response?.ok) {
    return {
      events: [],
      heroes
    };
  }

  const payload = (await response.json()) as TournamentEventListResponse;
  const items = (payload.items ?? []).filter((event) => event.status === "ongoing" || event.status === "completed");

  return {
    events: items,
    heroes
  };
};
