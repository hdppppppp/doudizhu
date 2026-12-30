export type AiPolicy = 'human' | 'net' | 'rules';
export type AiProfile = 'casual' | 'standard' | 'expert';
export interface AiMatch {
  version: 1; userId: string; humanSeat: number; profile: AiProfile; allocated: boolean;
  degraded: boolean; policies?: AiPolicy[]; modelActions: number; ruleActions: number; fallbacks: number;
}
export interface AiConfig {
  enabled: boolean; baseUrl: string; token: string; timeoutMs: number; profile: AiProfile;
}
