import os

from pymongo import MongoClient


def create_client() -> MongoClient:
    uri = os.getenv("MONGO")
    if not uri:
        raise RuntimeError("MONGO is required")
    return MongoClient(uri, serverSelectionTimeoutMS=3000)
