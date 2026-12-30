# Reproducer S7-01

Los fallos están corregidos. Sus pruebas corren con las demás, en `frontend/src/app/core/services/field-tracking-reads.spec.ts`:

```
cd frontend
npx ng test --watch=false --include='**/field-tracking-reads.spec.ts'
```
