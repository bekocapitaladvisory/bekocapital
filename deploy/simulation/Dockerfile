# Service de calcul (pricing, courbe des taux) de la démonstration en ligne. Contexte de construction : app/simulation.
FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml ./
COPY beko_simulation ./beko_simulation
RUN pip install --no-cache-dir .
# Le réseau privé de Fly est en IPv6 : écouter sur :: pour être joint à beko-capital-simulation.internal.
CMD ["uvicorn", "beko_simulation.main:app", "--host", "::", "--port", "8000"]
