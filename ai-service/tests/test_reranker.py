from app.retrieval.reranker import rerank_chunks


def test_rerank_promotes_exact_match():
    chunks = [
        {"chunkId": "1", "content": "General overview of cloud storage and buckets.", "similarityScore": 0.5},
        {"chunkId": "2", "content": "Reciprocal Rank Fusion merges vector and keyword hits with k=60.", "similarityScore": 0.4},
        {"chunkId": "3", "content": "Frontend uses Vite and Tailwind CSS.", "similarityScore": 0.6},
    ]
    reranked = rerank_chunks("Reciprocal Rank Fusion k=60", chunks, top_k=2)
    assert len(reranked) == 2
    assert reranked[0]["chunkId"] == "2"
