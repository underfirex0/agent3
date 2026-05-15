import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'

const CATEGORIES = [
  'Ciment', "Béton prêt à l'emploi", 'Industrie du béton et préfabrication',
  'Acier et Métallurgie', 'Céramique et Sanitaire', 'Marbre et Pierre naturelle',
  'Granulats et Sables', 'Brique et Terre cuite', 'Aluminium et Menuiserie',
  'Verre', 'Bois', 'Isolation', 'Étanchéité', 'Chimie du bâtiment',
  'Peinture et Revêtements', 'Mortiers industriels', 'Autres matériaux'
]

type ContentBlock = Anthropic.ContentBlock
type ToolUseBlock = Anthropic.ToolUseBlock
type TextBlock = Anthropic.TextBlock

async function classifyOne(
  company: { code: string; name: string; city: string },
  anthropicKey: string,
  supabaseUrl: string,
  supabaseKey: string
) {
  const logs: string[] = []
  const log = (m: string) => logs.push(`[${new Date().toLocaleTimeString('fr-FR')}] ${m}`)

  log(`▶ ${company.name} (${company.city})`)

  const client = new Anthropic({ apiKey: anthropicKey })

  const systemPrompt = `Tu es un expert en entreprises marocaines du secteur BTP et matériaux de construction.
Réponds TOUJOURS uniquement avec un JSON valide. Commence directement par {, sans texte avant ni après.
Format OBLIGATOIRE:
{
  "statut": "FABRICANT" ou "NON-FABRICANT",
  "categorie": "exactement une de: ${CATEGORIES.join(' | ')}",
  "site_web": "url complète ou null",
  "confiance": 0.0 à 1.0,
  "raison_statut": "explication avec preuves web",
  "raison_categorie": "pourquoi cette catégorie",
  "sources_consultees": ["url1", "url2"]
}`

  const userPrompt = `Recherche et classifie cette entreprise marocaine:
Nom: "${company.name}" | Ville: ${company.city} | Maroc
Fais 2 recherches web minimum. Réponds uniquement avec le JSON.`

  let finalText = ''
  let searchCount = 0

  try {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userPrompt }]
    let iterations = 0

    while (iterations < 8) {
      iterations++
      const response = await client.messages.create({
        model: 'claude-sonnet-4-5',
        max_tokens: 1024,
        system: systemPrompt,
        tools: [{ type: 'web_search_20250305' as const, name: 'web_search' }],
        messages
      })

      const toolUses = response.content.filter(b => b.type === 'tool_use') as ToolUseBlock[]
      searchCount += toolUses.length

      if (response.stop_reason === 'end_turn') {
        finalText = response.content.filter(b => b.type === 'text').map(b => (b as TextBlock).text).join('')
        break
      }

      if (response.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: response.content })
        messages.push({
          role: 'user',
          content: toolUses.map(tu => ({
            type: 'tool_result' as const,
            tool_use_id: tu.id,
            content: 'Search completed.'
          }))
        })
        continue
      }

      finalText = response.content.filter(b => b.type === 'text').map(b => (b as TextBlock).text).join('')
      break
    }

    log(`  ✓ ${searchCount} recherche(s) web`)

    const jsonStart = finalText.indexOf('{')
    const jsonEnd = finalText.lastIndexOf('}')
    if (jsonStart === -1 || jsonEnd === -1) throw new Error(`Pas de JSON dans: ${finalText.substring(0, 80)}`)
    const result = JSON.parse(finalText.substring(jsonStart, jsonEnd + 1))

    log(`  ✅ ${result.statut} | ${result.categorie} | ${Math.round((result.confiance || 0) * 100)}%`)
    if (result.site_web) log(`  🌐 ${result.site_web}`)

    const finalResult = { ...result, code: company.code, name: company.name, city: company.city }

    // Save to Supabase if configured
    if (supabaseUrl && supabaseKey && supabaseUrl !== 'your_supabase_url') {
      try {
        const supabase = createClient(supabaseUrl, supabaseKey)
        await supabase.from('classifications').upsert({
          code: company.code,
          name: company.name,
          city: company.city,
          statut: result.statut,
          categorie: result.categorie,
          site_web: result.site_web,
          confiance: result.confiance,
          raison_statut: result.raison_statut,
          raison_categorie: result.raison_categorie,
          sources_consultees: result.sources_consultees,
          updated_at: new Date().toISOString()
        }, { onConflict: 'code' })
        log(`  💾 Sauvegardé en DB`)
      } catch (dbErr) {
        log(`  ⚠ DB error: ${dbErr}`)
      }
    }

    return { result: finalResult, logs }

  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    log(`  ❌ ${msg}`)
    return {
      result: {
        code: company.code, name: company.name, city: company.city,
        statut: 'ERREUR', categorie: 'Autres matériaux',
        site_web: null, confiance: 0,
        raison_statut: msg, raison_categorie: '', sources_consultees: []
      },
      logs
    }
  }
}

export async function POST(req: NextRequest) {
  const { companies, anthropicKey, supabaseUrl, supabaseKey, concurrency = 5 } = await req.json()

  if (!companies?.length || !anthropicKey) {
    return NextResponse.json({ error: 'Missing companies or anthropicKey' }, { status: 400 })
  }

  // Process in parallel batches
  const results: Record<string, unknown>[] = []
  const allLogs: string[] = []

  for (let i = 0; i < companies.length; i += concurrency) {
    const batch = companies.slice(i, i + concurrency)
    const batchResults = await Promise.all(
      batch.map((company: { code: string; name: string; city: string }) =>
        classifyOne(company, anthropicKey, supabaseUrl || '', supabaseKey || '')
          .catch(e => ({
            result: { ...company, statut: 'ERREUR', categorie: 'Autres matériaux', site_web: null, confiance: 0, raison_statut: e.message, raison_categorie: '', sources_consultees: [] },
            logs: [`❌ ${company.name}: ${e.message}`]
          }))
      )
    )
    batchResults.forEach(r => { results.push(r.result); allLogs.push(...r.logs) })
  }

  return NextResponse.json({ results, logs: allLogs })
}
