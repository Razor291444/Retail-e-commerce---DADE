# Une seule recette pour tous les services Python : docker build --build-arg SERVICE=order-service
FROM python:3.13-slim
WORKDIR /app
RUN useradd --system --uid 10001 market
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common ./common
ARG SERVICE
COPY ${SERVICE}/ ./
USER market
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=6 --start-period=15s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=2)"]
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
