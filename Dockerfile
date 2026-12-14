# Imagem de produção: backend (FastAPI) e frontend (vite preview) no mesmo container.
# O front atende na porta 8080 e repassa /api e /admin para o back, que fica em 127.0.0.1:8000.

FROM node:24-slim AS front
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HOME=/opt/hf
COPY --from=front /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
# Torch só de CPU: a versão com placa de vídeo tem vários GB a mais e não é usada aqui.
RUN pip install torch --index-url https://download.pytorch.org/whl/cpu \
 && pip install -r backend/requirements.txt
# Modelo de embeddings das leis já dentro da imagem, para não baixar 2 GB a cada início.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-m3')"
COPY backend/ backend/
COPY docs/leis/ docs/leis/
COPY data/ data/
COPY --from=front /app/frontend /app/frontend
COPY infra/docker/app/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh
EXPOSE 8080
CMD ["/app/start.sh"]
