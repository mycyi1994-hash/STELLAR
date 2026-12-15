# Scout Report - Orbit7 - 2026-12-15

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_clock | Analyzed | 0 | 0 | 0 | 0 | 
| orbit7_guard | Analyzed | 1 | 9 | 0 | 0 | 
| orbit7_index | Analyzed | 40 | 19 | 0 | 9 | 
| orbit7_navfeed | Analyzed | 0 | 4 | 0 | 0 | 
| orbit7_oracle | Analyzed | 2 | 16 | 0 | 3 | 


Issues found:



- [Unsafe Unwrap](#unsafe-unwrap) (25 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (8 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (43 results) (Critical)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (11 results) (Medium)

- [Storage Change Events](#storage-change-events) (16 results) (Enhancement)



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:310:5 - 310:56](contracts/index/src/lib.rs) |
| 30 | contracts | [lib.rs:700:21 - 700:48](contracts/index/src/lib.rs) |
| 45 | contracts | [lib.rs:866:25 - 866:42](contracts/index/src/lib.rs) |
| 46 | contracts | [lib.rs:867:25 - 867:51](contracts/index/src/lib.rs) |
| 47 | contracts | [lib.rs:868:25 - 868:51](contracts/index/src/lib.rs) |
| 48 | contracts | [lib.rs:871:25 - 871:55](contracts/index/src/lib.rs) |
| 49 | contracts | [lib.rs:875:26 - 875:50](contracts/index/src/lib.rs) |
| 50 | contracts | [lib.rs:882:30 - 882:62](contracts/index/src/lib.rs) |
| 72 | contracts | [lib.rs:138:32 - 138:84](contracts/oracle/src/lib.rs) |
| 73 | contracts | [lib.rs:140:35 - 140:86](contracts/oracle/src/lib.rs) |
| 74 | contracts | [lib.rs:141:29 - 141:84](contracts/oracle/src/lib.rs) |
| 75 | contracts | [lib.rs:203:30 - 203:80](contracts/oracle/src/lib.rs) |
| 76 | contracts | [lib.rs:213:30 - 213:80](contracts/oracle/src/lib.rs) |
| 78 | contracts | [lib.rs:241:9 - 241:61](contracts/oracle/src/lib.rs) |
| 79 | contracts | [lib.rs:245:9 - 245:59](contracts/oracle/src/lib.rs) |
| 80 | contracts | [lib.rs:250:9 - 250:60](contracts/oracle/src/lib.rs) |
| 81 | contracts | [lib.rs:254:9 - 254:64](contracts/oracle/src/lib.rs) |
| 83 | contracts | [lib.rs:264:33 - 264:84](contracts/oracle/src/lib.rs) |
| 91 | contracts | [lib.rs:127:9 - 127:59](contracts/navfeed/src/lib.rs) |
| 92 | contracts | [lib.rs:131:9 - 131:61](contracts/navfeed/src/lib.rs) |
| 93 | contracts | [lib.rs:140:5 - 140:56](contracts/guard/src/lib.rs) |
| 97 | contracts | [lib.rs:167:17 - 167:37](contracts/guard/src/lib.rs) |
| 98 | contracts | [lib.rs:168:17 - 168:36](contracts/guard/src/lib.rs) |
| 99 | contracts | [lib.rs:256:20 - 256:44](contracts/guard/src/lib.rs) |
| 100 | contracts | [lib.rs:257:24 - 257:54](contracts/guard/src/lib.rs) |



## Resource Management



### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 7 | contracts | [lib.rs:415:5 - 415:50](contracts/index/src/lib.rs) |
| 9 | contracts | [lib.rs:435:5 - 435:50](contracts/index/src/lib.rs) |
| 11 | contracts | [lib.rs:480:5 - 480:54](contracts/index/src/lib.rs) |
| 27 | contracts | [lib.rs:586:9 - 586:54](contracts/index/src/lib.rs) |
| 40 | contracts | [lib.rs:814:9 - 814:54](contracts/index/src/lib.rs) |
| 68 | contracts | [lib.rs:128:9 - 128:37](contracts/oracle/src/lib.rs) |
| 69 | contracts | [lib.rs:130:9 - 130:37](contracts/oracle/src/lib.rs) |
| 89 | contracts | [lib.rs:75:9 - 75:62](contracts/navfeed/src/lib.rs) |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:330:9 - 330:34](contracts/index/src/lib.rs) |
| 2 | contracts | [lib.rs:354:5 - 354:98](contracts/index/src/lib.rs) |
| 3 | contracts | [lib.rs:358:5 - 358:31](contracts/index/src/lib.rs) |
| 4 | contracts | [lib.rs:386:18 - 386:31](contracts/index/src/lib.rs) |
| 5 | contracts | [lib.rs:393:23 - 393:57](contracts/index/src/lib.rs) |
| 10 | contracts | [lib.rs:442:30 - 442:57](contracts/index/src/lib.rs) |
| 13 | contracts | [lib.rs:493:12 - 493:48](contracts/index/src/lib.rs) |
| 14 | contracts | [lib.rs:496:19 - 496:55](contracts/index/src/lib.rs) |
| 15 | contracts | [lib.rs:497:22 - 497:58](contracts/index/src/lib.rs) |
| 16 | contracts | [lib.rs:501:29 - 501:46](contracts/index/src/lib.rs) |
| 17 | contracts | [lib.rs:501:58 - 501:73](contracts/index/src/lib.rs) |
| 18 | contracts | [lib.rs:505:30 - 505:57](contracts/index/src/lib.rs) |
| 19 | contracts | [lib.rs:517:25 - 517:53](contracts/index/src/lib.rs) |
| 20 | contracts | [lib.rs:518:12 - 518:47](contracts/index/src/lib.rs) |
| 21 | contracts | [lib.rs:519:21 - 519:47](contracts/index/src/lib.rs) |
| 22 | contracts | [lib.rs:524:19 - 524:52](contracts/index/src/lib.rs) |
| 23 | contracts | [lib.rs:525:23 - 525:34](contracts/index/src/lib.rs) |
| 24 | contracts | [lib.rs:542:5 - 542:58](contracts/index/src/lib.rs) |
| 26 | contracts | [lib.rs:582:12 - 582:73](contracts/index/src/lib.rs) |
| 28 | contracts | [lib.rs:618:31 - 618:57](contracts/index/src/lib.rs) |
| 29 | contracts | [lib.rs:639:12 - 639:54](contracts/index/src/lib.rs) |
| 31 | contracts | [lib.rs:723:22 - 723:98](contracts/index/src/lib.rs) |
| 32 | contracts | [lib.rs:735:13 - 735:36](contracts/index/src/lib.rs) |
| 33 | contracts | [lib.rs:742:37 - 742:69](contracts/index/src/lib.rs) |
| 34 | contracts | [lib.rs:745:35 - 745:51](contracts/index/src/lib.rs) |
| 35 | contracts | [lib.rs:771:22 - 771:35](contracts/index/src/lib.rs) |
| 36 | contracts | [lib.rs:776:23 - 776:49](contracts/index/src/lib.rs) |
| 37 | contracts | [lib.rs:780:37 - 780:53](contracts/index/src/lib.rs) |
| 38 | contracts | [lib.rs:783:35 - 783:54](contracts/index/src/lib.rs) |
| 39 | contracts | [lib.rs:809:12 - 809:47](contracts/index/src/lib.rs) |
| 42 | contracts | [lib.rs:869:25 - 869:51](contracts/index/src/lib.rs) |
| 43 | contracts | [lib.rs:878:21 - 878:42](contracts/index/src/lib.rs) |
| 51 | contracts | [lib.rs:896:22 - 896:35](contracts/index/src/lib.rs) |
| 52 | contracts | [lib.rs:903:43 - 903:62](contracts/index/src/lib.rs) |
| 53 | contracts | [lib.rs:949:19 - 949:53](contracts/index/src/lib.rs) |
| 54 | contracts | [lib.rs:950:9 - 950:43](contracts/index/src/lib.rs) |
| 55 | contracts | [lib.rs:959:25 - 959:51](contracts/index/src/lib.rs) |
| 56 | contracts | [lib.rs:961:21 - 961:45](contracts/index/src/lib.rs) |
| 57 | contracts | [lib.rs:963:9 - 963:50](contracts/index/src/lib.rs) |
| 58 | contracts | [lib.rs:980:9 - 980:56](contracts/index/src/lib.rs) |
| 70 | contracts | [lib.rs:173:28 - 173:50](contracts/oracle/src/lib.rs) |
| 71 | contracts | [lib.rs:174:20 - 174:65](contracts/oracle/src/lib.rs) |
| 94 | contracts | [lib.rs:145:13 - 145:48](contracts/guard/src/lib.rs) |



## DoS



### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 6 | contracts | [lib.rs:393:13 - 393:22](contracts/index/src/lib.rs) |
| 8 | contracts | [lib.rs:414:7 - 414:16](contracts/index/src/lib.rs) |
| 12 | contracts | [lib.rs:476:11 - 476:21](contracts/index/src/lib.rs) |
| 44 | contracts | [lib.rs:870:17 - 870:26](contracts/index/src/lib.rs) |
| 77 | contracts | [lib.rs:233:32 - 233:41](contracts/oracle/src/lib.rs) |
| 82 | contracts | [lib.rs:267:17 - 267:26](contracts/oracle/src/lib.rs) |
| 90 | contracts | [lib.rs:108:17 - 108:26](contracts/navfeed/src/lib.rs) |
| 96 | contracts | [lib.rs:176:24 - 176:33](contracts/guard/src/lib.rs) |


### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 25 | contracts | [lib.rs:578:9 - 580:10](contracts/index/src/lib.rs) |
| 41 | contracts | [lib.rs:865:9 - 884:10](contracts/index/src/lib.rs) |
| 95 | contracts | [lib.rs:166:5 - 182:6](contracts/guard/src/lib.rs) |



## Best Practices



### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 59 | contracts | [lib.rs:570:5 - 570:27](contracts/index/src/lib.rs) |
| 60 | contracts | [lib.rs:629:5 - 629:61](contracts/index/src/lib.rs) |
| 61 | contracts | [lib.rs:713:5 - 713:69](contracts/index/src/lib.rs) |
| 62 | contracts | [lib.rs:654:5 - 654:43](contracts/index/src/lib.rs) |
| 63 | contracts | [lib.rs:679:5 - 679:45](contracts/index/src/lib.rs) |
| 64 | contracts | [lib.rs:600:5 - 600:60](contracts/index/src/lib.rs) |
| 65 | contracts | [lib.rs:758:5 - 758:73](contracts/index/src/lib.rs) |
| 66 | contracts | [lib.rs:801:5 - 801:39](contracts/index/src/lib.rs) |
| 67 | contracts | [lib.rs:824:5 - 824:46](contracts/index/src/lib.rs) |
| 86 | contracts | [lib.rs:137:5 - 137:44](contracts/oracle/src/lib.rs) |
| 87 | contracts | [lib.rs:202:5 - 202:51](contracts/oracle/src/lib.rs) |
| 88 | contracts | [lib.rs:212:5 - 212:57](contracts/oracle/src/lib.rs) |


### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 84 | contracts | [lib.rs:137:27 - 137:43](contracts/oracle/src/lib.rs) |
| 85 | contracts | [lib.rs:229:29 - 229:48](contracts/oracle/src/lib.rs) |
| 101 | contracts | [lib.rs:231:29 - 231:48](contracts/guard/src/lib.rs) |
| 102 | contracts | [lib.rs:225:30 - 225:49](contracts/guard/src/lib.rs) |


