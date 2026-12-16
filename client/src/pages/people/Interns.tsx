import { Link, useNavigate, useParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import AppLayout from '../../layout/AppLayout'
import { Box, DataTable, Field, PageForm } from '../../components/ui'
import { useToast } from '../../components/Toast'
import { internsApi } from '../../api/client'
import { useCan } from '../../api/AuthContext'
import { PeopleActiveToggle } from './PeopleActiveToggle'

type Row = Record<string, unknown>

export function InternsList() {
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const canEdit = useCan('people.edit')

  const load = () => {
    setLoading(true)
    internsApi.list({ search: search || undefined, limit: 200 })
      .then((res) => {
        setRows(res.rows || [])
        setTotal(res.total || 0)
        setError('')
      })
      .catch((e: Error) => {
        setError(e.message)
        setRows([])
        setTotal(0)
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  return (
    <AppLayout title="Interns" subtitle={loading ? 'Loading…' : `${total} interns`}>
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      <Box
        title="Interns"
        type="primary"
        tools={(
          <Link to="/interns/create" className="btn btn-theme btn-sm">
            <i className="fas fa-plus" /> Create New
          </Link>
        )}
      >
        <DataTable
          search={search}
          onSearch={setSearch}
          rows={rows}
          exportName="interns"
          storageKey="interns_columns"
          onRefresh={load}
          onBulkDelete={async (ids) => {
            for (const id of ids) await internsApi.remove(id)
          }}
          columns={[
            { key: 'intern_code', label: 'Intern ID' },
            { key: 'name', label: 'Name' },
            { key: 'email', label: 'Email' },
            { key: 'phone', label: 'Phone' },
            { key: 'company_name', label: 'College / company' },
            {
              key: 'active',
              label: 'Status',
              exportable: false,
              render: (row) => {
                const active = Number(row.active) !== 0
                const id = Number(row.id)
                if (!canEdit) {
                  return <span className={active ? 'label label-success' : 'label label-default'}>{active ? 'Active' : 'Inactive'}</span>
                }
                return (
                  <PeopleActiveToggle
                    active={active}
                    busy={busyId === id}
                    onToggle={() => {
                      setBusyId(id)
                      internsApi.setActive(id, !active)
                        .then(() => {
                          setRows((current) => current.map((item) => (
                            Number(item.id) === id ? { ...item, active: active ? 0 : 1 } : item
                          )))
                        })
                        .catch((e: Error) => setError(e.message))
                        .finally(() => setBusyId(null))
                    }}
                  />
                )
              },
            },
            {
              key: 'actions',
              label: '',
              exportable: false,
              render: (row) => (
                <Link to={`/interns/${row.id}/edit`} className="btn btn-default btn-sm">Edit</Link>
              ),
            },
          ]}
        />
      </Box>
    </AppLayout>
  )
}

export function InternForm() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const toast = useToast()
  const [code, setCode] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [company, setCompany] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    internsApi.get(id).then((row) => {
      setCode(String(row.intern_code || ''))
      setFirstName(String(row.first_name || ''))
      setLastName(String(row.last_name || ''))
      setEmail(String(row.email || ''))
      setPhone(String(row.phone || ''))
      setCompany(String(row.company_name || ''))
      setNotes(String(row.notes || ''))
    }).catch((e: Error) => setError(e.message))
  }, [id])

  const submit = () => {
    setBusy(true)
    setError('')
    const body = {
      first_name: firstName.trim(),
      last_name: lastName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      company_name: company.trim(),
      notes: notes.trim(),
    }
    const req = isEdit && id ? internsApi.update(id, body) : internsApi.create(body)
    req.then((res) => {
      const created = String(res.payload?.intern_code || code || '')
      toast.success(res.messages?.[0] || (isEdit ? 'Intern updated' : `Intern ${created} created`))
      navigate('/interns')
    }).catch((err: Error) => {
      setError(err.message)
    }).finally(() => setBusy(false))
  }

  return (
    <AppLayout
      title={isEdit ? 'Edit intern' : 'New intern'}
      subtitle={code || 'ID is generated as INT-0000000001'}
      backTo="/interns"
    >
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      <PageForm
        cancelTo="/interns"
        onSubmit={submit}
        submitLabel={busy ? 'Saving…' : 'Save'}
        submitDisabled={busy}
      >
        {code ? <Field label="Intern ID"><input className="form-control" value={code} readOnly disabled /></Field> : (
          <p className="help-block">The intern ID is created automatically, for example INT-0000000001.</p>
        )}
        <Field label="First name" required>
          <input className="form-control" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
        </Field>
        <Field label="Last name">
          <input className="form-control" value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </Field>
        <Field label="Email">
          <input className="form-control" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Phone">
          <input className="form-control" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="College / company">
          <input className="form-control" value={company} onChange={(e) => setCompany(e.target.value)} />
        </Field>
        <Field label="Notes" full>
          <textarea className="form-control" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </PageForm>
    </AppLayout>
  )
}
