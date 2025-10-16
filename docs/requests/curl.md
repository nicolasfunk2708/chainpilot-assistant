# curl Snippets

Status:
```bash
curl -s http://localhost:3000/api/kenny/status | jq
```

ABC Overview:
```bash
curl -s http://localhost:3000/api/kenny/simulate \
 -H "Content-Type: application/json" \
 -d '{"kind":"abc_overview"}' | jq
```

Capital at Risk:
```bash
curl -s http://localhost:3000/api/kenny/simulate \
 -H "Content-Type: application/json" \
 -d '{"kind":"optimize_capital","topN":10}' | jq
```

Coverage Window:
```bash
curl -s http://localhost:3000/api/kenny/simulate \
 -H "Content-Type: application/json" \
 -d '{"kind":"coverage_window","sku":"SKU-123","days":30}' | jq
```

Orders Today (CSV):
```bash
curl -s http://localhost:3000/api/kenny/export/orders \
 -H "Content-Type: application/json" \
 -d '{"todayOnly":true}' | jq
```
