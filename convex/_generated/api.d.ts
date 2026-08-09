/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as bots from "../bots.js";
import type * as channels from "../channels.js";
import type * as devtools from "../devtools.js";
import type * as files from "../files.js";
import type * as helpers from "../helpers.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as messages from "../messages.js";
import type * as progress from "../progress.js";
import type * as reactions from "../reactions.js";
import type * as testSeed from "../testSeed.js";
import type * as typing from "../typing.js";
import type * as users from "../users.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  bots: typeof bots;
  channels: typeof channels;
  devtools: typeof devtools;
  files: typeof files;
  helpers: typeof helpers;
  http: typeof http;
  invites: typeof invites;
  messages: typeof messages;
  progress: typeof progress;
  reactions: typeof reactions;
  testSeed: typeof testSeed;
  typing: typeof typing;
  users: typeof users;
  workspaces: typeof workspaces;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
