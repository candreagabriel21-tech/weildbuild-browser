'use client';

// (user request) /play/<game-id> - opens WeildBuild on the game's info
// page (see GameInfoPage). Guests are joined automatically with the
// "You joined as Guest-<number>!" pop-up.
import { GameInfoPage } from "@/components/app/GameInfoPage";

export default function PlayGamePage() {
  return <GameInfoPage />;
}
