# ChatCurate (v2.0)

A privacy-first, single-file WhatsApp Export Curating, Link Intelligence & Annotation Studio.

## What is New in v2.0
- **Paragraph Link-Extractor & Canonical Link Sieve:** Paste any messy paragraph containing URLs; automatically strips tracking parameters (`utm_*`, `si=`), normalizes YouTube URLs, separates matched vs. unmatched links, and supports batch Include/Exclude/Invert filtering.
- **2-Pass AI + Google Search Grounding Engine:** Classifies communities/topics behind URLs in your export and runs a Pass 2 deep fallback search to isolate unindexed or private links with context-inferred descriptions.
- **Semantic Topic & Community Filtering:** Include or exclude entire communities (e.g., Calisthenics, Gym, Programming) across both message text and AI-indexed link summaries.

## Core v1.0 Foundation
- Local WhatsApp `.txt` parser & adaptive conversational bundler
- Global Keyword Sieve with configurable context windows (`±1`, `±2`, or full section)
- Custom Quick-Labels Manager, optional commentary, and built-in **No Comment** fast-track
- Multi-format export (`.md`, `.txt`, `.json`)