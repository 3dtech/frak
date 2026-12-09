/**
 * Browser (IIFE) build entry: the regular entry plus the legacy compatibility
 * layers, i.e. all classes exposed on the global object and the `.extend()`
 * shim for old-style class inheritance.
 */

// The regular entry must be evaluated first: it loads gl-matrix and friends,
// which the engine modules expect to find on the global object
export * from "entry";
export { default } from "entry";

import "compat/LegacyGlobals";
import "compat/ClassExtendShim";
