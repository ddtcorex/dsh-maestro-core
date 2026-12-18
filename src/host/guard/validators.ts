import { defineDomain, type DomainValidator } from '../store/index.js'

const GUARD_TIERS = new Set(['allow', 'journal', 'ask', 'deny'])

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function isPositiveInt(v: unknown): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v > 0
}

const guardValidator: DomainValidator = {
  parse(v: any) {
    if (v == null) return { ok: true }
    if (typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'guard must be object' }
    if (v.rules !== undefined) {
      if (!isPlainObject(v.rules)) return { ok: false, error: 'rules object' }
      for (const tier of Object.values(v.rules)) {
        if (tier !== null && !(typeof tier === 'string' && GUARD_TIERS.has(tier))) {
          return { ok: false, error: 'rules values allow|journal|ask|deny|null' }
        }
      }
    }
    for (const key of ['protectedBranches', 'protectedPaths', 'guardPaths'] as const) {
      if (v[key] !== undefined && !isStringArray(v[key])) return { ok: false, error: `${key} string[]` }
    }
    if (v.workingDirContainment !== undefined) {
      if (!isPlainObject(v.workingDirContainment)) return { ok: false, error: 'workingDirContainment object' }
      for (const key of ['enabled', 'spillReads'] as const) {
        if (v.workingDirContainment[key] !== undefined && typeof v.workingDirContainment[key] !== 'boolean') {
          return { ok: false, error: `workingDirContainment.${key} boolean` }
        }
      }
    }
    if (v.journal !== undefined) {
      if (!isPlainObject(v.journal)) return { ok: false, error: 'journal object' }
      for (const key of ['enabled', 'allowCounters'] as const) {
        if (v.journal[key] !== undefined && typeof v.journal[key] !== 'boolean') {
          return { ok: false, error: `journal.${key} boolean` }
        }
      }
      for (const key of ['retainDays', 'retainFiles'] as const) {
        if (v.journal[key] !== undefined && !isPositiveInt(v.journal[key])) {
          return { ok: false, error: `journal.${key} positive integer` }
        }
      }
    }
    // Unknown keys are ignored: the live store still carries retired v1 keys.
    return { ok: true }
  }
}
try { defineDomain('guard', guardValidator) } catch {}
const guardBlacklistValidator: DomainValidator = {
  parse(v:any) {
    if (v==null) return {ok:true}
    if (typeof v!=='object') return {ok:false, error:'guardBlacklist object'}
    if (v.patterns && !Array.isArray(v.patterns)) return {ok:false, error:'patterns array'}
    if (v.placeholders && typeof v.placeholders!=='object') return {ok:false, error:'placeholders object'}
    return {ok:true}
  }
}
try { defineDomain('guardBlacklist', guardBlacklistValidator) } catch {}
export { guardValidator, guardBlacklistValidator }
