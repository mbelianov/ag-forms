# PAP signed-PDF storage: lifecycle policy and account verification

Deployment assets for Stories 9 and 12 in [`docs2/PAP-TEST-USER-STORIES.md`](../../docs2/PAP-TEST-USER-STORIES.md).
Findings behind them: [`docs2/O-4-TECHNICAL-SPIKE-REPORT.md`](../../docs2/O-4-TECHNICAL-SPIKE-REPORT.md).

| File | Purpose |
|---|---|
| `lifecycle-policy.template.json` | Two lifecycle rules for blobs under `pap-pdfs/pap/`: move to the **Cold** tier `__COLD_DAYS__` days after creation and delete `__DELETE_DAYS__` days after creation (retention), and delete blobs still tagged `state=pending` after 14 days (orphans; the application re-tags a referenced blob `committed` on read and retries the commit, so a signed PDF does not stay `pending`). The two day values are the only parameters. |
| `verify-storage-account.ps1` | Checks the account is suitable (StorageV2, no hierarchical namespace, no blob/container soft delete, no versioning, no public access, TLS 1.2+), reports the account default access tier (warns if it is not Hot) and optionally applies the policy. |

## Use

```powershell
az login
# 1. Read-only check (always run first). Defaults: Cold after 90 days, delete after 730 days (24 months).
./verify-storage-account.ps1 -ResourceGroup <rg> -AccountName <storage-account>
# 2. Apply the policy (only if the check passed)
./verify-storage-account.ps1 -ResourceGroup <rg> -AccountName <storage-account> -ColdDays 90 -DeleteDays 730 -Apply
```

`-ColdDays` and `-DeleteDays` are the only place the retention periods are set; `-ColdDays` must be less than `-DeleteDays`. The application has no retention setting; it relies on blob existence only. A new or recreated PDF is a new blob, so its clock starts again.

## Cold tier

- The `tierToCold` lifecycle action moves blobs to the Cold access tier. Check the current Microsoft documentation ("Optimize costs by automatically managing the data lifecycle", Azure Blob Storage) that `tierToCold` is available for your account type and region before applying; `-Apply` fails with a service error if it is not.
- Cold has a 90-day minimum storage period. Deleting a blob that was moved to Cold less than 90 days earlier (that is, between day 90 and day 180 after creation) incurs an early-deletion charge. This is accepted (plan CR-2, A3): reverting a test usually happens within days, while the PDF is still on Hot.
- The reasoning depends on the account **default access tier being Hot**; the script prints the value and warns otherwise.

## Rules to keep in mind

- **Container `pap-pdfs`, blob names `pap/{examinationId}/{guid}.pdf`.** The template filters on the prefix `pap-pdfs/pap/`. If the application uses another container or prefix, change the template with it.
- **One lifecycle policy per storage account.** `-Apply` replaces the whole policy. The script stops if other rules exist; merge them into the template, or pass `-Force` only when replacing them is intended.
- **Lifecycle runs about once a day.** A new or edited policy can take up to 24 hours to take effect, and tiering and deletion can lag the nominal day counts by about a day.
- **Do not enable blob soft delete or versioning** on this account. They would keep deleted PDFs past the retention period. The script fails the check if either is on.
- **The storage account is shared** with Table Storage, so run the check before changing any account-level setting.
