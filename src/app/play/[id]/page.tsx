'use client';

// (user request) /play/<game-id> - opens WeildBuild on the game's info
// page (see GameInfoPage). Visitors with no session auto-join as guest.
import { GameInfoPage } from "@/components/app/GameInfoPage";

export default function PlayGamePage() {
  return <GameInfoPage />;
}
