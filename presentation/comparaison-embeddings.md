# Comparaison des modèles d'embedding

11 novembre 2026 · mesure faite pendant l'étape 3 (RAG), point 4

## Question posée

Quel modèle d'embedding utiliser pour retrouver la bonne fiche à partir d'une question en français ?
Le modèle par défaut de Chroma (`all-MiniLM-L6-v2`) est entraîné surtout sur de l'anglais.

## Méthode

- Les 20 fiches découpées en 80 passages (`src/rag/chunks.js`), indexées une fois par modèle.
- 26 questions :
  - les 10 du golden dataset ;
  - 12 questions de démarches écrites pour l'occasion (une par fiche non couverte), **sans reprendre les mots des fiches** ;
  - 4 questions hors sujet en plus de celle sur la météo.
- La question « J'ai un problème avec ma facture » est ambiguë : elle est exclue des scores.
- Pour chaque question : les 3 passages les plus proches et la distance du meilleur (0 = sens identique).
- Tous les modèles tournent en local, gratuitement, via la librairie déjà installée avec Chroma.

## Résultats

| Modèle | Bonne fiche en 1er | Bonne fiche dans le top 3 | Pire distance d'une bonne réponse | Meilleure distance hors sujet |
|---|---|---|---|---|
| `all-MiniLM-L6-v2` (défaut, anglais) | 13 / 20 | 15 / 20 | 0,530 | 0,465 |
| `paraphrase-multilingual-MiniLM-L12-v2` | **17 / 20** | **19 / 20** | 0,686 | 0,616 |
| `multilingual-e5-small` | 17 / 20 | 18 / 20 | 0,179 | 0,162 |

Lecture : pour qu'un seuil sépare parfaitement les vraies questions du hors sujet, il faudrait que la 4e colonne soit plus petite que la 5e. Ce n'est le cas pour aucun modèle.

### Ce que ça veut dire

- **Le modèle par défaut est mauvais en français** : 7 questions sur 20 ne trouvent pas la bonne fiche en premier. Exemples : « Mon bébé est né hier » renvoie la fiche « occupation du domaine public », et « Mon père est décédé » renvoie le recyparc. Les questions hors sujet sont souvent **plus proches** des fiches que les vraies questions : un seuil est impossible.
- **Le MiniLM multilingue** retrouve 17 fiches sur 20 en premier et 19 sur 20 dans le top 3. Les hors sujet sont nettement plus loin (0,62 à 0,76), sauf deux vraies questions formulées très différemment des fiches : « véranda » (0,654) et « vieux frigo » (0,686).
- **E5** a d'aussi bons classements, mais toutes ses distances sont tassées entre 0,08 et 0,21. Un seuil serait très fragile. Il est aussi 7 fois plus lent à indexer (81 s contre 12 s) et demande d'ajouter `query:` / `passage:` devant les textes : plus de choses à expliquer.

## Seuil de distance

Avec le MiniLM multilingue :
- **seuil à 0,60** : rejette tous les hors sujet, mais aussi « véranda » et « frigo » (2 vraies questions sur 20) ;
- **seuil à 0,70** : garde toutes les vraies questions, mais laisse passer « restaurant » (0,616) et « météo » (0,634).

Le seuil n'est pas le seul garde-fou :
1. **Claude classe d'abord la demande** : le hors sujet part en `accueil` avant même la recherche. C'est ce qui s'est passé pour la météo à l'étape 2.
2. **Le prompt de réponse** dira à Claude de répondre « je ne sais pas » si les passages ne contiennent pas la réponse.

Le seuil est donc un **troisième filet**. Il vaut mieux qu'il soit permissif (0,70), pour ne pas bloquer de vraies questions.

## Problème de lenteur découvert

La fonction d'embedding fournie par Chroma (`DefaultEmbeddingFunction`) **recharge le modèle à chaque appel** :

| | Temps pour transformer une question en vecteur |
|---|---|
| `DefaultEmbeddingFunction` (actuel) | ~1 100 ms à chaque question |
| Même modèle chargé une seule fois | 32 ms la 1re fois, puis ~5 ms |

Sur une borne, c'est plus d'une seconde perdue à chaque demande. Une fonction d'embedding à nous, d'une vingtaine de lignes, qui charge le modèle une seule fois au démarrage règlerait le problème. Elle utiliserait `@huggingface/transformers`, déjà installé avec Chroma.

## Décisions prises (Dylan)

1. **Modèle** : `paraphrase-multilingual-MiniLM-L12-v2`.
2. **Seuil** : 0,70, un filet permissif (`MAX_DISTANCE` dans `src/rag/search.js`).
3. **Lenteur** : notre propre fonction d'embedding, qui charge le modèle une seule fois (`src/rag/embedding.js`). Vérifié après changement : environ 1,4 s pour la toute première question (chargement du modèle), puis environ 15 ms par recherche complète.
4. **Script de mesure** : non conservé dans le projet. Les résultats ci-dessus font foi.

## Limites de cette mesure

- 20 questions pertinentes seulement : un écart de 1 ou 2 questions n'est pas significatif.
- Les 12 questions supplémentaires ont été écrites par l'assistant : elles sont à relire.
- La mesure porte sur la recherche seule, pas sur la réponse finale rédigée par Claude.
