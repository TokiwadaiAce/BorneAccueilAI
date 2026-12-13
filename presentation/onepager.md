# Borne d'accueil intelligente

23 octobre 2026 · Dylan

**Moins de files, plus de démarches réussies du premier coup.**

**Le constat.** À l'accueil d'un hôtel de ville, beaucoup de visiteurs font la file pour une simple question ou se trompent de guichet. Et trop souvent, ils repartent sans le bon document et doivent revenir.

**Notre solution.** Une borne vocale placée à l'entrée. Le citoyen explique sa demande avec ses propres mots. L'assistant IA la comprend et répond immédiatement quand il le peut. Sinon, il délivre un ticket pour le bon guichet, avec la liste exacte des documents à présenter.

```mermaid
flowchart LR
    subgraph Citoyen
        start((Arrivée)) --> demande[Formule sa demande]
    end
    subgraph borne [Borne IA]
        comprend[Comprend, anonymise] --> gw{Quel cas ?}
        gw -->|question simple| repond[Répond, cite la source]
        gw -->|démarche| ticket[Ticket + documents]
        repond --> fin(((Résolu)))
    end
    subgraph Services
        humain[Accueil humain]
        guichet[Guichet dédié]
    end
    demande --> comprend
    gw -->|en cas de doute| humain
    ticket --> guichet
```

**Ce que vous y gagnez**

- Des files d'attente plus courtes et un accueil désengorgé
- Des citoyens qui arrivent au guichet avec un dossier complet
- Des agents recentrés sur les demandes qui demandent une expertise
- Le coût de chaque échange mesuré et maîtrisé

**Confiance et conformité.** Aucune donnée personnelle conservée (RGPD), transparence sur l'usage de l'IA (AI Act), un agent humain toujours joignable et des réponses fondées uniquement sur vos fiches démarches.

**Sous le capot**

- **Compréhension :** un LLM appelé via API (Anthropic, OpenAI ou Mistral), avec des réponses structurées en JSON et validées par Zod
- **Connaissance :** un RAG sur vos fiches démarches, indexées dans une base vectorielle Chroma, avec citation des sources
- **Actions :** un serveur MCP qui expose trois outils (recherche FAQ, état des files, attribution de guichet) ; l'agent utilise les deux premiers, le ticket est délivré par le code après confirmation du citoyen
- **Voix :** reconnaissance vocale avec la Web Speech API, synthèse vocale locale avec Piper
- **Plateforme et sécurité :** API Node.js et Express dans un conteneur Docker, suivi des coûts par échange, masquage des données personnelles et protection contre la prompt injection
