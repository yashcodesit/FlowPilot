from limits.storage import RedisStorage, storage_from_string


def test_redis_backend_can_be_initialized():
    # The client connects lazily. Creating the storage only loads its driver.
    assert isinstance(storage_from_string("redis://localhost:6379/0"), RedisStorage)
