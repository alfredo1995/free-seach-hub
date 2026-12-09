#!/usr/bin/env node
// Persistence Test for FREE SEARCH HUB

import { createStorage, getStorageType, resetStorage } from './src/storage/index.ts';

async function testPersistence() {
  console.log('=== Persistence Test ===\n');
  
  // Clean up any existing test file
  resetStorage();
  const fs = await import('fs/promises');
  try {
    await fs.unlink('./test-persist.json');
  } catch {}
  try {
    await fs.unlink('./test-persist.db');
  } catch {}
  
  try {
    const storage = await createStorage({ path: './test-persist.db' });
    console.log(`Storage backend: ${getStorageType()}`);
    
    // Test 1: Quota persistence
    console.log('\n--- Test 1: Quota Persistence ---');
    await storage.set('quota:brave:monthly:2026-01', 100, 86400);
    await storage.increment('quota:brave:monthly:2026-01', 5);
    const quota = await storage.get('quota:brave:monthly:2026-01');
    console.log(`Quota after increment: ${quota} (expected: 105)`);
    console.log(quota === 105 ? 'PASS' : 'FAIL');
    
    // Test 2: Metrics persistence
    console.log('\n--- Test 2: Metrics Persistence ---');
    await storage.recordMetric('brave', 'search', true, 150);
    await storage.recordMetric('tavily', 'search', false, 200, 'timeout');
    const metrics = await storage.getMetrics();
    console.log(`Metrics count: ${metrics.length} (expected: 2)`);
    console.log(metrics.length === 2 ? 'PASS' : 'FAIL');
    
    // Test 3: Provider health persistence
    console.log('\n--- Test 3: Provider Health Persistence ---');
    await storage.saveProviderHealth('brave', true, 150, undefined, 0, false, undefined);
    const health = await storage.getProviderHealth('brave');
    console.log(`Health persisted: ${health?.healthy === true ? 'YES' : 'NO'}`);
    console.log(`Latency: ${health?.latencyMs}ms, Failures: ${health?.consecutiveFailures}`);
    console.log(health?.healthy === true ? 'PASS' : 'FAIL');
    
    // Test 4: Cache persistence
    console.log('\n--- Test 4: Cache Persistence ---');
    await storage.setCache('search:test-query', { results: ['a', 'b'] }, 60);
    const cached = await storage.getCache('search:test-query');
    console.log(`Cache retrieved: ${cached ? 'YES' : 'NO'}`);
    console.log(cached ? 'PASS' : 'FAIL');
    
    // Test 5: Discovered URLs persistence
    console.log('\n--- Test 5: Discovered URLs Persistence ---');
    await storage.addDiscoveredUrl('https://example.com/page1', 'sitemap', 'sitemap', 'Page 1');
    const urls = await storage.getDiscoveredUrls('sitemap');
    console.log(`Discovered URLs: ${urls.length} (expected: 1)`);
    console.log(urls.length === 1 ? 'PASS' : 'FAIL');
    
    // Close and reopen to test persistence across restarts
    console.log('\n--- Test 6: Restart Persistence ---');
    await storage.close();
    await resetStorage();
    
    const storage2 = await createStorage({ path: './test-persist.db' });
    console.log(`Storage backend after restart: ${getStorageType()}`);
    
    const quota2 = await storage2.get('quota:brave:monthly:2026-01');
    const health2 = await storage2.getProviderHealth('brave');
    const metrics2 = await storage2.getMetrics('brave');
    const cached2 = await storage2.getCache('search:test-query');
    const urls2 = await storage2.getDiscoveredUrls('sitemap');
    
    console.log(`Quota after restart: ${quota2} (expected: 105)`);
    console.log(`Health after restart: ${health2?.healthy === true ? 'YES' : 'NO'}`);
    console.log(`Metrics after restart: ${metrics2.length} (expected: 1)`);
    console.log(`Cache after restart: ${cached2 ? 'YES' : 'NO'}`);
    console.log(`URLs after restart: ${urls2.length} (expected: 1)`);
    
    const allPassed = quota2 === 105 && 
                      health2?.healthy === true && 
                      metrics2.length === 1 && 
                      cached2 && 
                      urls2.length === 1;
    
    storage2.close();
    
    console.log(`\n=== RESULT: ${allPassed ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'} ===`);
    return allPassed;
  } catch (error) {
    console.error('Persistence test failed:', error);
    return false;
  }
}

testPersistence().then(passed => {
  process.exit(passed ? 0 : 1);
});