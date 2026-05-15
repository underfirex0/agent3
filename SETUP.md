# Setup en 3 étapes

## 1. Supabase — créer la table

Va sur https://supabase.com → New project → SQL Editor → colle et exécute:

```sql
create table classifications (
  code text primary key,
  name text,
  city text,
  statut text,
  categorie text,
  site_web text,
  confiance float,
  raison_statut text,
  raison_categorie text,
  sources_consultees text[],
  updated_at timestamptz default now()
);
```

Puis récupère: Settings → API → Project URL + anon public key

## 2. Lancer en local

```bash
npm install
npm run dev
# → http://localhost:3000
```

## 3. Déployer sur Vercel

```bash
npm i -g vercel
vercel
```

Ajouter les variables d'environnement sur Vercel:
- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
