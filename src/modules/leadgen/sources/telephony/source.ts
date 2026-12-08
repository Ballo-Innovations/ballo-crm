// leadgen source `telephony` (E13-23): the webhook parse. Server side, loaded by index.ts.

import type { SourceParser } from "../types";
import { parseCallEvents } from "./service";

export const parse: SourceParser = (payload) => parseCallEvents(payload);
