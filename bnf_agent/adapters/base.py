from abc import ABC, abstractmethod
class Adapter(ABC):
    @abstractmethod
    def read(self, source): ...
class CSVAdapter(Adapter):
    def read(self, source):
        from bnf_agent.ingestion.csv_reader import read_csv
        return read_csv(source)
class MemoryAdapter(Adapter):
    def __init__(self, records): self.records=list(records)
    def read(self, source=None): return self.records
