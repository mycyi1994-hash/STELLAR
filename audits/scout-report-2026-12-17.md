# Scout reports, 2026-12-17

`cargo scout-audit -m contracts/<crate>/Cargo.toml --output-format md` (0.3.19), one report per crate, concatenated.

---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_clock | Analyzed | 0 | 0 | 0 | 0 | 

Issues found:


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_oracle | Analyzed | 0 | 6 | 0 | 0 | 

Issues found:

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (2 results) (Medium)

- [Avoid Vec Map Input](#avoid-vec-map-input) (2 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (2 results) (Medium)

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:257:32 - 257:41](contracts/oracle/src/lib.rs) |
| 3 | contracts | [lib.rs:291:17 - 291:26](contracts/oracle/src/lib.rs) |

## Best Practices

### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 4 | contracts | [lib.rs:253:29 - 253:48](contracts/oracle/src/lib.rs) |
| 5 | contracts | [lib.rs:161:27 - 161:43](contracts/oracle/src/lib.rs) |

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:152:9 - 152:37](contracts/oracle/src/lib.rs) |
| 1 | contracts | [lib.rs:154:9 - 154:37](contracts/oracle/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_guard | Analyzed | 0 | 3 | 0 | 0 | 

Issues found:

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (1 results) (Medium)

- [Avoid Vec Map Input](#avoid-vec-map-input) (2 results) (Medium)

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:196:24 - 196:33](contracts/guard/src/lib.rs) |

## Best Practices

### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:246:30 - 246:49](contracts/guard/src/lib.rs) |
| 2 | contracts | [lib.rs:252:29 - 252:48](contracts/guard/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_index | Analyzed | 0 | 9 | 0 | 0 | 

Issues found:

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (4 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (5 results) (Medium)

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:441:13 - 441:22](contracts/index/src/lib.rs) |
| 1 | contracts | [lib.rs:462:7 - 462:16](contracts/index/src/lib.rs) |
| 4 | contracts | [lib.rs:521:11 - 521:21](contracts/index/src/lib.rs) |
| 8 | contracts | [lib.rs:918:17 - 918:26](contracts/index/src/lib.rs) |

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:463:5 - 463:50](contracts/index/src/lib.rs) |
| 3 | contracts | [lib.rs:482:5 - 482:50](contracts/index/src/lib.rs) |
| 5 | contracts | [lib.rs:525:5 - 525:54](contracts/index/src/lib.rs) |
| 6 | contracts | [lib.rs:635:9 - 635:54](contracts/index/src/lib.rs) |
| 7 | contracts | [lib.rs:862:9 - 862:54](contracts/index/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_navfeed | Analyzed | 0 | 2 | 0 | 0 | 

Issues found:

- [Dynamic Storage](#dynamic-storage) (1 results) (Medium)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (1 results) (Medium)

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:85:9 - 85:62](contracts/navfeed/src/lib.rs) |

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:118:17 - 118:26](contracts/navfeed/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_weighted | Analyzed | 0 | 12 | 0 | 0 | 

Issues found:

- [Avoid Vec Map Input](#avoid-vec-map-input) (1 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (6 results) (Medium)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (5 results) (Medium)

## Best Practices

### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 11 | contracts | [lib.rs:713:53 - 713:74](contracts/weighted/src/lib.rs) |

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:505:5 - 505:50](contracts/weighted/src/lib.rs) |
| 3 | contracts | [lib.rs:524:5 - 524:50](contracts/weighted/src/lib.rs) |
| 4 | contracts | [lib.rs:567:5 - 567:54](contracts/weighted/src/lib.rs) |
| 6 | contracts | [lib.rs:666:5 - 666:50](contracts/weighted/src/lib.rs) |
| 8 | contracts | [lib.rs:722:9 - 724:52](contracts/weighted/src/lib.rs) |
| 9 | contracts | [lib.rs:970:9 - 970:54](contracts/weighted/src/lib.rs) |

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:477:13 - 477:22](contracts/weighted/src/lib.rs) |
| 2 | contracts | [lib.rs:504:7 - 504:16](contracts/weighted/src/lib.rs) |
| 5 | contracts | [lib.rs:563:11 - 563:21](contracts/weighted/src/lib.rs) |
| 7 | contracts | [lib.rs:654:15 - 654:24](contracts/weighted/src/lib.rs) |
| 10 | contracts | [lib.rs:1027:17 - 1027:26](contracts/weighted/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_factory | Analyzed | 0 | 0 | 0 | 0 | 

Issues found:


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_hedge | Analyzed | 0 | 2 | 0 | 0 | 

Issues found:

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (2 results) (Medium)

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:278:19 - 278:28](contracts/hedge/src/lib.rs) |
| 1 | contracts | [lib.rs:325:21 - 325:30](contracts/hedge/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_quorum | Analyzed | 0 | 5 | 0 | 0 | 

Issues found:

- [Dynamic Storage](#dynamic-storage) (1 results) (Medium)

- [Avoid Vec Map Input](#avoid-vec-map-input) (2 results) (Medium)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (2 results) (Medium)

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:284:13 - 284:41](contracts/quorum/src/lib.rs) |

## Best Practices

### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 3 | contracts | [lib.rs:351:29 - 351:48](contracts/quorum/src/lib.rs) |
| 4 | contracts | [lib.rs:224:62 - 224:78](contracts/quorum/src/lib.rs) |

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:336:17 - 336:26](contracts/quorum/src/lib.rs) |
| 2 | contracts | [lib.rs:364:17 - 364:26](contracts/quorum/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_backing | Analyzed | 0 | 4 | 0 | 0 | 

Issues found:

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (2 results) (Medium)

- [Front Running](#front-running) (1 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (1 results) (Medium)

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:138:18 - 138:27](contracts/backing/src/lib.rs) |
| 3 | contracts | [lib.rs:172:22 - 172:31](contracts/backing/src/lib.rs) |

## MEV

### Front Running

**Impact:** Medium

**Issue:** The transferred amount should be checked against a minimum to prevent front-running

**Description:** This lint checks for potential front-running vulnerabilities in token transfers

[**Learn More**](Consider implementing a minimum amount check before the transfer)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:95:9 - 95:42](contracts/backing/src/lib.rs) |

## Resource Management

### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:152:9 - 152:56](contracts/backing/src/lib.rs) |


---

## Scout Report - Orbit7 - 2026-12-17

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_lab_fixture | Analyzed | 0 | 2 | 0 | 0 | 

Issues found:

- [Avoid Vec Map Input](#avoid-vec-map-input) (1 results) (Medium)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (1 results) (Medium)

## Best Practices

### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:89:29 - 89:48](contracts/lab-fixture/src/lib.rs) |

## DoS

### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:99:17 - 99:26](contracts/lab-fixture/src/lib.rs) |

