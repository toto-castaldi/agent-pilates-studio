// Generated JavaScript is embedded from the versioned scenario catalog during build.
import type { ExpectedResponse } from './conversation.js';

export const catalog: {
  scenarios: {
    id: string;
    profile?: string;
    identity: { firstName: string; lastName: string };
    turns: { response: ExpectedResponse }[];
  }[];
};
