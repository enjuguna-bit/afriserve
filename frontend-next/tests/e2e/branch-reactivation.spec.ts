import { expect, test } from '@playwright/test'

const apiBaseUrl = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4010/api'

test('administrator can reactivate a deactivated branch from Branch Management', async ({ page }) => {
  const loginResponse = await page.request.post(`${apiBaseUrl}/auth/login`, {
    data: { email: 'admin@afriserve.local', password: 'Admin@123' },
  })
  expect(loginResponse.ok()).toBeTruthy()
  const { token } = await loginResponse.json() as { token: string }
  const headers = { Authorization: `Bearer ${token}` }

  const regionsResponse = await page.request.get(`${apiBaseUrl}/regions`, { headers })
  expect(regionsResponse.ok()).toBeTruthy()
  const regions = await regionsResponse.json() as { data: Array<{ id: number; is_active: number }> }
  const activeRegion = regions.data.find((region) => Number(region.is_active) === 1)
  expect(activeRegion).toBeTruthy()

  const uniqueId = Date.now().toString(36).toUpperCase()
  const branchName = `Reactivation E2E ${uniqueId}`
  const createResponse = await page.request.post(`${apiBaseUrl}/branches`, {
    headers,
    data: {
      name: branchName,
      locationAddress: '14 Test Avenue',
      county: 'Nakuru',
      town: 'Molo',
      regionId: activeRegion!.id,
      branchCode: `RA-${uniqueId}`,
    },
  })
  expect(createResponse.status()).toBe(201)
  const branch = await createResponse.json() as { id: number }

  try {
    await page.addInitScript((value) => {
      window.sessionStorage.setItem('__afriserve_access_token', value)
    }, token)
    await page.goto('/admin/branches')
    await expect(page.getByRole('heading', { name: 'Branch Management', exact: true })).toBeVisible()

    const row = page.locator('tbody tr').filter({ hasText: branchName })
    await expect(row).toHaveCount(1)
    await expect(row.locator('td').nth(3)).toHaveText('active')

    await row.getByRole('button', { name: 'Deactivate', exact: true }).click()
    await expect(row.locator('td').nth(3)).toHaveText('inactive')

    const reactivateButton = row.getByRole('button', { name: 'Reactivate', exact: true })
    await expect(reactivateButton).toBeEnabled()
    await reactivateButton.click()

    await expect(row.locator('td').nth(3)).toHaveText('active')
    const branchResponse = await page.request.get(`${apiBaseUrl}/branches/${branch.id}`, { headers })
    expect(branchResponse.ok()).toBeTruthy()
    const updated = await branchResponse.json() as { is_active: number }
    expect(Number(updated.is_active)).toBe(1)
  } finally {
    await page.request.delete(`${apiBaseUrl}/branches/${branch.id}/permanent`, { headers })
  }
})
