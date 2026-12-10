-- Available and In Stock are both deployable. Keep In Stock as the only name.
SET NAMES utf8mb4;

UPDATE assets a
JOIN status_labels available_status ON available_status.id = a.status_id
  AND available_status.name = 'Available'
  AND available_status.type = 'deployable'
JOIN status_labels in_stock ON in_stock.id = (
  SELECT id FROM (
    SELECT id FROM status_labels
    WHERE deleted_at IS NULL AND type = 'deployable' AND name = 'In Stock'
    ORDER BY default_label DESC, id ASC
    LIMIT 1
  ) picked
)
SET a.status_id = in_stock.id, a.updated_at = NOW();

UPDATE status_labels
SET deleted_at = NOW(), updated_at = NOW()
WHERE name = 'Available' AND type = 'deployable' AND deleted_at IS NULL;

INSERT INTO schema_migrations (version, description)
SELECT '063_merge_available_into_in_stock', 'Replace the Available status with In Stock'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM schema_migrations WHERE version = '063_merge_available_into_in_stock'
);
