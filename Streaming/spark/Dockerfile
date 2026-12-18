# Une seule image pour le temps réel (stream_job.py) et le batch (lake_orchestrator.py).
FROM apache/spark:3.5.3-python3
USER root
ARG MAVEN=https://repo1.maven.org/maven2
# Kafka, PostgreSQL, Delta Lake et S3 : téléchargés une fois, au build.
ADD --chmod=644 ${MAVEN}/org/apache/spark/spark-sql-kafka-0-10_2.12/3.5.3/spark-sql-kafka-0-10_2.12-3.5.3.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/org/apache/spark/spark-token-provider-kafka-0-10_2.12/3.5.3/spark-token-provider-kafka-0-10_2.12-3.5.3.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/org/apache/kafka/kafka-clients/3.4.1/kafka-clients-3.4.1.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/org/apache/commons/commons-pool2/2.11.1/commons-pool2-2.11.1.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/org/postgresql/postgresql/42.7.4/postgresql-42.7.4.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/io/delta/delta-spark_2.12/3.3.0/delta-spark_2.12-3.3.0.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/io/delta/delta-storage/3.3.0/delta-storage-3.3.0.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/org/apache/hadoop/hadoop-aws/3.3.4/hadoop-aws-3.3.4.jar /opt/spark/jars/
ADD --chmod=644 ${MAVEN}/com/amazonaws/aws-java-sdk-bundle/1.12.262/aws-java-sdk-bundle-1.12.262.jar /opt/spark/jars/

COPY requirements.txt /app/requirements.txt
RUN python3 -m pip install --no-cache-dir --upgrade pip \
 && python3 -m pip install --no-cache-dir --only-binary grpcio -r /app/requirements.txt \
 && python3 -m pip install --no-cache-dir --no-deps delta-spark==3.3.0 importlib-metadata zipp
COPY *.py /app/
RUN mkdir -p /checkpoints && chown spark:spark /checkpoints
ENV PYTHONPATH=/opt/spark/python:/opt/spark/python/lib/py4j-0.10.9.7-src.zip PYTHONUNBUFFERED=1
WORKDIR /app
USER spark
CMD ["/opt/spark/bin/spark-submit", "--master", "local[2]", "--driver-memory", "900m", "/app/stream_job.py"]
