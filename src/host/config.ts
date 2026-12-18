import { load } from './store/index.js'

export async function readSupervisorConfig(): Promise<Record<string, any>> {
  try {
    const doc: any = await load()
    if (doc?.domains?.supervisor && typeof doc.domains.supervisor === 'object' && !Array.isArray(doc.domains.supervisor)) {
      return doc.domains.supervisor as Record<string, any>
    }
  } catch {}
  return {}
}
