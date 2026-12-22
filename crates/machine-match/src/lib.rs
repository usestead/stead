//! Exact byte matching for `ReplaceText`, proved correct by Verus.
//!
//! `ReplaceText` edits a file only when the old text occurs exactly once, at
//! the offset returned here. A wrong count or offset would silently change the
//! wrong bytes, so this crate proves both for sources and patterns of any
//! length. `cargo verus verify -p machine-match` checks the proof; an ordinary
//! build erases every specification.

// Clippy counts specification lines and ghost parameters as code.
#![allow(clippy::too_many_arguments, clippy::too_many_lines)]
// The invariants are stated over the loop index.
#![allow(clippy::needless_range_loop)]
#![allow(clippy::missing_const_for_fn)]

use vstd::prelude::*;

verus! {

/// The most match offsets [`find_matches`] returns.
pub const MAX_POSITIONS: usize = 10;

/// `pattern` occurs in `source` at `offset`.
pub open spec fn occurs_at(source: Seq<u8>, pattern: Seq<u8>, offset: int) -> bool {
    &&& 0 <= offset
    &&& offset + pattern.len() <= source.len()
    &&& source.subrange(offset, offset + pattern.len()) == pattern
}

/// Every offset where `pattern` occurs within the first `end` bytes, ascending.
pub open spec fn occurrences(source: Seq<u8>, pattern: Seq<u8>, end: int) -> Seq<int>
    decreases end,
{
    if end <= 0 {
        Seq::empty()
    } else {
        let earlier = occurrences(source, pattern, end - 1);
        if occurs_at(source, pattern, end - pattern.len()) {
            earlier.push(end - pattern.len())
        } else {
            earlier
        }
    }
}

/// The first `length` pattern bytes are the last `length` of the first `end`
/// source bytes.
spec fn suffix_matches(source: Seq<u8>, pattern: Seq<u8>, length: int, end: int) -> bool {
    &&& 0 <= length <= end <= source.len()
    &&& length <= pattern.len()
    &&& forall|i: int| 0 <= i < length ==> source[end - length + i] == #[trigger] pattern[i]
}

/// `length` is the longest match shorter than `limit` that ends at `end`.
spec fn is_longest(
    source: Seq<u8>,
    pattern: Seq<u8>,
    length: int,
    limit: int,
    end: int,
) -> bool {
    &&& length < limit
    &&& suffix_matches(source, pattern, length, end)
    &&& forall|other: int|
        length < other < limit ==> !#[trigger] suffix_matches(source, pattern, other, end)
}

/// `prefix[i]` is the longest proper border of the first `i + 1` pattern bytes.
spec fn is_border_table(pattern: Seq<u8>, prefix: Seq<usize>, filled: int) -> bool {
    forall|i: int|
        0 <= i < filled ==> is_longest(pattern, pattern, #[trigger] prefix[i] as int, i + 1, i + 1)
}

proof fn lemma_extend(source: Seq<u8>, pattern: Seq<u8>, length: int, end: int)
    requires
        0 <= length < pattern.len(),
        0 <= end < source.len(),
    ensures
        suffix_matches(source, pattern, length + 1, end + 1) <==> (suffix_matches(
            source,
            pattern,
            length,
            end,
        ) && source[end] == pattern[length]),
{
    if suffix_matches(source, pattern, length + 1, end + 1) {
        assert(source[end + 1 - (length + 1) + length] == pattern[length]);
        assert forall|i: int| 0 <= i < length implies source[end - length + i]
            == #[trigger] pattern[i] by {
            assert(source[end + 1 - (length + 1) + i] == pattern[i]);
        }
    }
}

/// Of two matches ending together, the shorter is a border of the longer.
proof fn lemma_shorter_is_border(
    source: Seq<u8>,
    pattern: Seq<u8>,
    shorter: int,
    longer: int,
    end: int,
)
    requires
        shorter <= longer,
        suffix_matches(source, pattern, longer, end),
    ensures
        suffix_matches(source, pattern, shorter, end) <==> suffix_matches(
            pattern,
            pattern,
            shorter,
            longer,
        ),
{
    if 0 <= shorter {
        assert forall|i: int| 0 <= i < shorter implies source[end - shorter + i]
            == #[trigger] pattern[longer - shorter + i] by {
            assert(source[end - longer + (longer - shorter + i)] == pattern[longer - shorter + i]);
        }
        if suffix_matches(source, pattern, shorter, end) {
            assert forall|i: int| 0 <= i < shorter implies pattern[longer - shorter + i]
                == #[trigger] pattern[i] by {
                assert(source[end - shorter + i] == pattern[i]);
                assert(source[end - shorter + i] == pattern[longer - shorter + i]);
            }
        }
        if suffix_matches(pattern, pattern, shorter, longer) {
            assert forall|i: int| 0 <= i < shorter implies source[end - shorter + i]
                == #[trigger] pattern[i] by {
                assert(pattern[longer - shorter + i] == pattern[i]);
                assert(source[end - shorter + i] == pattern[longer - shorter + i]);
            }
        }
    }
}

proof fn lemma_full_match(source: Seq<u8>, pattern: Seq<u8>, end: int)
    requires
        0 <= end <= source.len(),
    ensures
        suffix_matches(source, pattern, pattern.len() as int, end) <==> occurs_at(
            source,
            pattern,
            end - pattern.len(),
        ),
{
    let offset = end - pattern.len();
    if occurs_at(source, pattern, offset) {
        assert forall|i: int| 0 <= i < pattern.len() implies source[offset + i]
            == #[trigger] pattern[i] by {
            assert(source.subrange(offset, end)[i] == source[offset + i]);
        }
    }
    if suffix_matches(source, pattern, pattern.len() as int, end) {
        assert(source.subrange(offset, end) =~= pattern);
    }
}

/// [`occurrences`] holds each matching offset once, in ascending order.
pub proof fn lemma_occurrences(source: Seq<u8>, pattern: Seq<u8>, end: int)
    requires
        end <= source.len(),
        0 < pattern.len(),
    ensures
        forall|offset: int| #[trigger]
            occurrences(source, pattern, end).contains(offset) <==> (occurs_at(
                source,
                pattern,
                offset,
            ) && offset + pattern.len() <= end),
        forall|i: int, j: int|
            0 <= i < j < occurrences(source, pattern, end).len() ==> occurrences(
                source,
                pattern,
                end,
            )[i] < occurrences(source, pattern, end)[j],
    decreases end,
{
    if end > 0 {
        lemma_occurrences(source, pattern, end - 1);
        let earlier = occurrences(source, pattern, end - 1);
        let last = end - pattern.len();
        let all = occurrences(source, pattern, end);
        assert forall|offset: int| #[trigger] all.contains(offset) <==> (occurs_at(
            source,
            pattern,
            offset,
        ) && offset + pattern.len() <= end) by {
            if all.contains(offset) {
                let i = choose|i: int| 0 <= i < all.len() && all[i] == offset;
                if i < earlier.len() {
                    assert(earlier[i] == offset);
                    assert(earlier.contains(offset));
                }
            }
            if occurs_at(source, pattern, offset) && offset + pattern.len() <= end {
                if offset == last {
                    assert(all[earlier.len() as int] == offset);
                } else {
                    assert(earlier.contains(offset));
                    let i = choose|i: int| 0 <= i < earlier.len() && earlier[i] == offset;
                    assert(all[i] == offset);
                }
            }
        }
        if occurs_at(source, pattern, last) {
            assert forall|i: int| 0 <= i < earlier.len() implies #[trigger] earlier[i] < last by {
                assert(earlier.contains(earlier[i]));
            }
        }
    }
}

/// Shortens `matched` until `byte` extends it or nothing is left to shorten.
///
/// `matched` is the longest pattern prefix that ends just before `byte`; the
/// result is the longest one that ends with `byte`.
fn advance(
    pattern: &[u8],
    prefix: &[usize],
    matched: usize,
    byte: u8,
    Ghost(source): Ghost<Seq<u8>>,
    Ghost(end): Ghost<int>,
    Ghost(limit): Ghost<int>,
) -> (extended: usize)
    requires
        0 <= end < source.len(),
        source[end] == byte,
        matched < limit <= pattern@.len(),
        matched <= prefix@.len() <= pattern@.len(),
        is_border_table(pattern@, prefix@, matched as int),
        is_longest(source, pattern@, matched as int, limit, end),
    ensures
        extended <= matched + 1,
        is_longest(source, pattern@, extended as int, limit + 1, end + 1),
{
    let mut matched = matched;
    while matched > 0 && byte != pattern[matched]
        invariant
            0 <= end < source.len(),
            source[end] == byte,
            matched < limit <= pattern@.len(),
            matched <= prefix@.len() <= pattern@.len(),
            is_border_table(pattern@, prefix@, matched as int),
            suffix_matches(source, pattern@, matched as int, end),
            forall|other: int|
                matched < other < limit && #[trigger] suffix_matches(source, pattern@, other, end)
                    ==> pattern@[other] != byte,
        decreases matched,
    {
        let shorter = prefix[matched - 1];
        proof {
            assert(is_longest(pattern@, pattern@, shorter as int, matched as int, matched as int));
            lemma_shorter_is_border(source, pattern@, shorter as int, matched as int, end);
            assert forall|other: int|
                shorter < other < limit && #[trigger] suffix_matches(
                    source,
                    pattern@,
                    other,
                    end,
                ) implies pattern@[other] != byte by {
                if other < matched {
                    lemma_shorter_is_border(source, pattern@, other, matched as int, end);
                }
            }
        }
        matched = shorter;
    }
    let extended = if byte == pattern[matched] {
        matched + 1
    } else {
        matched
    };
    proof {
        lemma_extend(source, pattern@, matched as int, end);
        assert forall|other: int| extended < other < limit + 1 implies !#[trigger] suffix_matches(
            source,
            pattern@,
            other,
            end + 1,
        ) by {
            lemma_extend(source, pattern@, other - 1, end);
        }
    }
    extended
}

/// Counts every occurrence of `pattern` in `source`, overlapping ones included,
/// and returns the first [`MAX_POSITIONS`] offsets in ascending order.
///
/// Verus does not check callers outside this crate: an empty `pattern` panics.
pub fn find_matches(source: &[u8], pattern: &[u8]) -> (result: (usize, Vec<usize>))
    requires
        0 < pattern@.len(),
    ensures
        ({
            let (count, positions) = result;
            let all = occurrences(source@, pattern@, source@.len() as int);
            &&& count == all.len()
            &&& positions@.len() == if count < MAX_POSITIONS { count } else { MAX_POSITIONS }
            &&& forall|i: int| 0 <= i < positions@.len() ==> #[trigger] positions@[i] == all[i]
        }),
        result.0 == 0 ==> forall|offset: int| !occurs_at(source@, pattern@, offset),
        result.0 == 1 ==> forall|offset: int|
            occurs_at(source@, pattern@, offset) <==> offset == result.1@[0],
{
    let mut prefix: Vec<usize> = vec![0; pattern.len()];
    let mut length = 0;
    for index in 1..pattern.len()
        invariant
            0 < pattern@.len(),
            prefix@.len() == pattern@.len(),
            is_border_table(pattern@, prefix@, index as int),
            is_longest(pattern@, pattern@, length as int, index as int, index as int),
    {
        length = advance(
            pattern,
            &prefix,
            length,
            pattern[index],
            Ghost(pattern@),
            Ghost(index as int),
            Ghost(index as int),
        );
        prefix[index] = length;
    }

    let mut matched = 0;
    let mut count = 0;
    let mut positions: Vec<usize> = Vec::with_capacity(MAX_POSITIONS);
    for index in 0..source.len()
        invariant
            0 < pattern@.len(),
            prefix@.len() == pattern@.len(),
            is_border_table(pattern@, prefix@, pattern@.len() as int),
            is_longest(source@, pattern@, matched as int, pattern@.len() as int, index as int),
            count <= index,
            count == occurrences(source@, pattern@, index as int).len(),
            positions@.len() == if count < MAX_POSITIONS { count } else { MAX_POSITIONS },
            forall|i: int|
                0 <= i < positions@.len() ==> #[trigger] positions@[i] == occurrences(
                    source@,
                    pattern@,
                    index as int,
                )[i],
    {
        matched = advance(
            pattern,
            &prefix,
            matched,
            source[index],
            Ghost(source@),
            Ghost(index as int),
            Ghost(pattern@.len() as int),
        );
        proof {
            lemma_full_match(source@, pattern@, index + 1);
        }
        if matched == pattern.len() {
            count += 1;
            if positions.len() < MAX_POSITIONS {
                positions.push(index + 1 - pattern.len());
            }
            proof {
                let length = pattern@.len() as int;
                let shorter = prefix@[length - 1] as int;
                assert(is_longest(pattern@, pattern@, shorter, length, length));
                lemma_shorter_is_border(source@, pattern@, shorter, length, index + 1);
                assert forall|other: int|
                    shorter < other < length implies !#[trigger] suffix_matches(
                    source@,
                    pattern@,
                    other,
                    index + 1,
                ) by {
                    lemma_shorter_is_border(source@, pattern@, other, length, index + 1);
                }
            }
            matched = prefix[matched - 1];
        }
    }
    proof {
        let all = occurrences(source@, pattern@, source@.len() as int);
        lemma_occurrences(source@, pattern@, source@.len() as int);
        assert forall|offset: int| #[trigger]
            occurs_at(source@, pattern@, offset) implies all.contains(offset) by {}
        if count == 1 {
            assert(all.contains(all[0]));
        }
    }
    (count, positions)
}

} // verus!

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::{collection::vec, prop_assert_eq, proptest};

    proptest! {
        #[test]
        fn match_count_and_retained_offsets_agree_with_byte_windows(
            // A small alphabet makes repeated bytes and overlapping matches common.
            source in vec(0_u8..4, 0..256),
            pattern in vec(0_u8..4, 1..12),
        ) {
            let mut expected_positions: Vec<_> = source
                .windows(pattern.len())
                .enumerate()
                .filter_map(|(offset, window)| (window == pattern).then_some(offset))
                .collect();
            let expected_count = expected_positions.len();
            expected_positions.truncate(MAX_POSITIONS);

            let (count, positions) = find_matches(&source, &pattern);
            prop_assert_eq!(count, expected_count);
            prop_assert_eq!(positions, expected_positions);
        }
    }

    #[test]
    fn finds_overlapping_matches_and_retains_only_the_first_ten_positions() {
        let (count, positions) = find_matches(b"aaaa", b"aa");

        assert_eq!(count, 3);
        assert_eq!(positions, [0, 1, 2]);
    }
}
