# syntax=docker/dockerfile:1
# Serveur de reconnaissance vocale Vosk (WebSocket, port 2700), utilisé par /listen de soundbox.
#   docker build -t zedboard/vosk docker/vosk
# Modèle plus précis mais bien plus lourd (~1,4 Go, plusieurs Go de RAM) :
#   --build-arg VOSK_MODEL=vosk-model-fr-0.22
# À ne pas exposer publiquement : le protocole permet au client de charger un autre modèle.

FROM alphacep/kaldi-vosk-server:latest
ARG VOSK_MODEL=vosk-model-small-fr-0.22
RUN wget -q "https://alphacephei.com/vosk/models/${VOSK_MODEL}.zip" -O /tmp/model.zip \
 && unzip -q /tmp/model.zip -d /opt \
 && mv "/opt/${VOSK_MODEL}" /opt/vosk-model \
 && rm /tmp/model.zip
ENV VOSK_MODEL_PATH=/opt/vosk-model \
    VOSK_SAMPLE_RATE=16000
EXPOSE 2700
WORKDIR /opt/vosk-server/websocket
CMD ["python3", "./asr_server.py"]
