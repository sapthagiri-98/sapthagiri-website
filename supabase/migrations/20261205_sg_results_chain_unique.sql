-- QA defect D-007: identical concurrent submissions of the same assessment inserted several identical result rows
-- (the "previous result" check happens before the insert). The duplicates turned a single assessment into a fake "no movement" history.
-- A result may supersede a given predecessor only once (and a task has only one first result). The service ignores the duplicate (unique violation).
-- Additive; sg_results is empty at the time of writing, so the index builds instantly.
create unique index if not exists uq_sg_results_chain on app.sg_results (task_id, (coalesce(supersedes_id, 0)));
