'use client';

// (user request) /game/<game-id> - the second share-link form. Opens the
// exact same game info page as /play/<game-id> (see GameInfoPage).
import { GameInfoPage } from "@/components/app/GameInfoPage";

export default function GameIdPage() {
  return <GameInfoPage />;
}
