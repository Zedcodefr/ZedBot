import type { AnyEvent } from '@zedboard/core';
import { type GameController, games } from '../controller.ts';
import { createGameButtons } from './game-buttons.ts';
import { createGameDeleted } from './game-deleted.ts';
import { createGameReveal } from './game-reveal.ts';
import guildCreate from './guild-create.ts';

export const createGameEvents = (controller: GameController): AnyEvent[] => [
  createGameButtons(controller),
  createGameReveal(controller),
  ...createGameDeleted(controller),
];

export const events: AnyEvent[] = [guildCreate, ...createGameEvents(games)];
