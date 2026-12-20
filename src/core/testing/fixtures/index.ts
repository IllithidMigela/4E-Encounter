import type { Fixture } from "../types";
import { ACTION_ECONOMY_FIXTURES } from "./actionEconomy";
import { ATTACK_DAMAGE_FIXTURES } from "./attackDamage";
import { CONDITION_FIXTURES } from "./conditions";
import { ONGOING_DAMAGE_FIXTURES } from "./ongoingDamage";
import { OPPORTUNITY_ATTACK_FIXTURES } from "./opportunityAttackReaction";
import { ZONE_FIXTURES } from "./zones";
import { AURA_FIXTURES } from "./auras";
import { FORCED_MOVEMENT_DYING_FIXTURES } from "./forcedMovementDying";
import { SURPRISE_ROUND_FIXTURES } from "./surpriseRound";
import { INITIATIVE_FIXTURES } from "./initiative";
import { VISIBILITY_FIXTURES } from "./visibility";

export { FIXTURE_GROUP_LABELS, OUT_OF_SCOPE, REQUIRED_RULES } from "./scope";

export const ALL_FIXTURES: readonly Fixture[] = [
  ...ACTION_ECONOMY_FIXTURES,
  ...ATTACK_DAMAGE_FIXTURES,
  ...CONDITION_FIXTURES,
  ...ONGOING_DAMAGE_FIXTURES,
  ...OPPORTUNITY_ATTACK_FIXTURES,
  ...ZONE_FIXTURES,
  ...AURA_FIXTURES,
  ...FORCED_MOVEMENT_DYING_FIXTURES,
  ...SURPRISE_ROUND_FIXTURES,
  ...INITIATIVE_FIXTURES,
  ...VISIBILITY_FIXTURES,
];
