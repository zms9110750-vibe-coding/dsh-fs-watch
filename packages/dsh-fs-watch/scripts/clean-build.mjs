/**
 * Remove the intermediate TypeScript emit directory after bundling.
 *
 * `.build/` only exists so `tsc` can lower the standard decorators before the
 * bundler sees the code; it is not shipped.
 */
import { rmSync } from 'node:fs'

rmSync('build-tmp', { recursive: true, force: true })

