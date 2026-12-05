# Short-term report evidence

The owner wants short- and long-term research, with AI reasoning from evidence and code controlling sizing and fills. This change addresses the short-term forecast blocker: a qualifying verified NGX price signal can cite its official daily summary without requiring fundamentals or two news articles. It does not claim that price data alone supports a long-term investment assessment.

- Freeze the exact verified NGX source alongside news and require every new price-grounded stock action to cite it.
- Keep code-computed score, configurable minimum, liquidity, fresh-session, existing position, privacy and budget controls. News remains optional evidence, and the model is instructed not to infer financials or corroboration from price alone.
- State the gap when company financial evidence is missing. Complete long-term financial sourcing and analysis require a separate change.
- Preserve the shape and validation of existing stored reports. Independently validate source and numeric facts at reservation and claim validation.
- Test qualifying and below-threshold signals, forged or absent citations, frozen level calculations, missing fundamentals, report publication, existing reports and permissions in disposable data.

The current draft independently recomputes a price-only score and requires it to pass the threshold. This can exclude an idea whose full score qualifies because of corroborated news, contrary to the existing news-bonus policy. Do not merge until full-score provenance preserves that policy or the owner explicitly changes it. Price-only text is constrained to verified templates; more substantive AI reasoning requires separately verified evidence.
